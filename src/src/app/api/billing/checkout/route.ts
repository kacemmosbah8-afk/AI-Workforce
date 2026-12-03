import { tenant } from "@/lib/tenant";
import { createPaddleTransaction, getPaddleConfig, getPaddlePrice, getPaddlePriceId, isCardRequiredFreeTrialPrice, type PaddleBillingInterval, type PaddlePlanKey } from "@/lib/paddle";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "private, no-store" };
const allowedPlans = new Set<PaddlePlanKey>(["starter", "pro", "business"]);

function sameOrigin(request: Request) {
  const origin = request.headers.get("origin");
  if (origin) {
    try { return new URL(origin).origin === new URL(request.url).origin; }
    catch { return false; }
  }
  return request.headers.get("sec-fetch-site") !== "cross-site";
}

export async function POST(request: Request) {
  if (request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json") {
    return Response.json({ error: "Content-Type must be application/json." }, { status: 415, headers });
  }
  if (!sameOrigin(request)) return Response.json({ error: "Cross-origin requests are not allowed." }, { status: 403, headers });

  let body: any;
  try {
    const raw = await request.text();
    if (new TextEncoder().encode(raw).byteLength > 2000) return Response.json({ error: "Request is too large." }, { status: 413, headers });
    body = JSON.parse(raw);
  } catch {
    return Response.json({ error: "Invalid JSON body." }, { status: 400, headers });
  }
  if (!body || typeof body !== "object" || Array.isArray(body) ||
      Object.keys(body).some((key) => !["plan_key", "billing_interval"].includes(key)) ||
      typeof body.plan_key !== "string" || !allowedPlans.has(body.plan_key as PaddlePlanKey) ||
      (body.billing_interval !== undefined && !["month", "year"].includes(body.billing_interval))) {
    return Response.json({ error: "Choose a supported plan and billing interval." }, { status: 400, headers });
  }

  const planKey = body.plan_key as PaddlePlanKey;
  const billingInterval = (body.billing_interval || "month") as PaddleBillingInterval;
  const config = getPaddleConfig();
  const priceId = getPaddlePriceId(planKey, billingInterval);
  if (!config.apiKey || !config.clientToken || !config.webhookSecret || !priceId) {
    return Response.json({ error: "Paid checkout is not configured for this plan and billing interval yet." }, { status: 503, headers });
  }
  let verifiedPrice;
  try {
    verifiedPrice = await getPaddlePrice(priceId);
  } catch {
    return Response.json({ error: "The selected Paddle price could not be verified." }, { status: 503, headers });
  }
  if (!isCardRequiredFreeTrialPrice(verifiedPrice, billingInterval)) {
    return Response.json({ error: "This plan is not configured for the required seven-day card-required free trial." }, { status: 409, headers });
  }

  const account = await tenant(async (client, workspaceId) => {
    const member = await client.query(
      `select role from public.workspace_members
        where workspace_id=$1 and user_id::text=current_setting('app.user_id',true) and status='active'
        limit 1`,
      [workspaceId],
    );
    if (!["owner", "admin"].includes(member.rows[0]?.role)) return { forbidden: true as const };
    const workspace = await client.query(
      "select id,owner_user_id,plan_key from public.workspaces where id=$1 and deleted_at is null",
      [workspaceId],
    );
    if (!workspace.rows[0]) return { missing: true as const };
    const existing = await client.query(
      "select status from public.subscriptions where workspace_id=$1 limit 1",
      [workspaceId],
    );
    if (existing.rows[0] && ["active", "trialing", "past_due", "paused"].includes(existing.rows[0].status)) {
      return { subscription_exists: true as const };
    }
    const plan = await client.query(
      "select plan_key from public.plans where plan_key=$1 and is_active=true",
      [planKey],
    );
    if (!plan.rows[0]) return { plan_missing: true as const };

    // Expire abandoned attempts before reserving a new checkout. The partial
    // unique index prevents concurrent requests from opening duplicate Paddle
    // transactions for the same workspace.
    await client.query(
      `update public.billing_checkout_attempts
          set status='expired',updated_at=now()
        where workspace_id=$1 and status in ('creating','ready') and expires_at<=now()`,
      [workspaceId],
    );
    const reservation = await client.query(
      `insert into public.billing_checkout_attempts(workspace_id,plan_key,billing_interval,status,expires_at)
       values($1,$2,$3,'creating',now()+interval '15 minutes')
       on conflict (workspace_id) where status in ('creating','ready') do nothing
       returning id`,
      [workspaceId, planKey, billingInterval],
    );
    if (!reservation.rows[0]) return { checkout_in_progress: true as const };
    return {
      workspace_id: workspaceId,
      owner_user_id: String(workspace.rows[0].owner_user_id),
      current_plan_key: workspace.rows[0].plan_key,
      checkout_attempt_id: String(reservation.rows[0].id),
    };
  });

  if (account === null) return Response.json({ error: "Unauthorized" }, { status: 401, headers });
  if ("forbidden" in account) return Response.json({ error: "Only workspace owners and admins can change billing." }, { status: 403, headers });
  if ("missing" in account) return Response.json({ error: "Workspace not found." }, { status: 404, headers });
  if ("subscription_exists" in account) return Response.json({ error: "This workspace already has a subscription. Use Manage billing to change or cancel it." }, { status: 409, headers });
  if ("plan_missing" in account) return Response.json({ error: "Selected plan is not available." }, { status: 404, headers });
  if ("checkout_in_progress" in account) return Response.json({ error: "A checkout is already being prepared for this workspace. Please finish it or try again in a few minutes.", code: "CHECKOUT_IN_PROGRESS" }, { status: 409, headers });

  let transaction: Awaited<ReturnType<typeof createPaddleTransaction>>;
  try {
    transaction = await createPaddleTransaction(priceId, {
      workspace_id: account.workspace_id,
      owner_user_id: account.owner_user_id,
      plan_key: planKey,
      billing_interval: billingInterval,
    });
  } catch {
    await tenant(async (client, workspaceId) => {
      if (workspaceId === account.workspace_id) {
        await client.query(
          `update public.billing_checkout_attempts
              set status='failed',updated_at=now()
            where id=$1 and workspace_id=$2 and status='creating'`,
          [account.checkout_attempt_id, workspaceId],
        );
      }
    }).catch(() => undefined);
    return Response.json({ error: "Paddle could not prepare checkout. Check the platform billing configuration and retry." }, { status: 502, headers });
  }

  try {
    await tenant(async (client, workspaceId) => {
      if (workspaceId !== account.workspace_id) throw new Error("Workspace context changed during checkout.");
      const saved = await client.query(
        `update public.billing_checkout_attempts
            set status='ready',provider_transaction_id=$1,updated_at=now()
          where id=$2 and workspace_id=$3 and status='creating'
          returning id`,
        [transaction.transactionId, account.checkout_attempt_id, workspaceId],
      );
      if (!saved.rows[0]) throw new Error("Checkout reservation could not be finalized.");
    });
  } catch {
    // Do not release the reservation: Paddle has already created a transaction.
    // Keeping it locked until its short expiry avoids duplicate provider checkouts
    // if the database is temporarily unavailable after the external side effect.
    return Response.json({ error: "Checkout was prepared but could not be finalized. Please retry in 15 minutes or contact support.", code: "CHECKOUT_FINALIZATION_PENDING" }, { status: 503, headers });
  }

  return Response.json({
    transaction_id: transaction.transactionId,
    status: transaction.status,
    environment: config.environment,
  }, { status: 201, headers });
}
