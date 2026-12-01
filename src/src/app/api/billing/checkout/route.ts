import { tenant } from "@/lib/tenant";
import { createPaddleTransaction, getPaddleConfig, getPaddlePriceId, type PaddlePlanKey } from "@/lib/paddle";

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
      Object.keys(body).some((key) => key !== "plan_key") ||
      typeof body.plan_key !== "string" || !allowedPlans.has(body.plan_key as PaddlePlanKey)) {
    return Response.json({ error: "Choose a supported paid plan." }, { status: 400, headers });
  }

  const planKey = body.plan_key as PaddlePlanKey;
  const config = getPaddleConfig();
  const priceId = getPaddlePriceId(planKey);
  if (!config.apiKey || !config.clientToken || !config.webhookSecret || !priceId) {
    return Response.json({ error: "Paid checkout is not configured for this plan yet." }, { status: 503, headers });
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
    return {
      workspace_id: workspaceId,
      owner_user_id: String(workspace.rows[0].owner_user_id),
      current_plan_key: workspace.rows[0].plan_key,
    };
  });

  if (account === null) return Response.json({ error: "Unauthorized" }, { status: 401, headers });
  if ("forbidden" in account) return Response.json({ error: "Only workspace owners and admins can change billing." }, { status: 403, headers });
  if ("missing" in account) return Response.json({ error: "Workspace not found." }, { status: 404, headers });
  if ("subscription_exists" in account) return Response.json({ error: "This workspace already has a subscription. Use Manage billing to change or cancel it." }, { status: 409, headers });
  if ("plan_missing" in account) return Response.json({ error: "Selected plan is not available." }, { status: 404, headers });

  try {
    const transaction = await createPaddleTransaction(priceId, {
      workspace_id: account.workspace_id,
      owner_user_id: account.owner_user_id,
      plan_key: planKey,
    });
    return Response.json({
      transaction_id: transaction.transactionId,
      status: transaction.status,
      environment: config.environment,
    }, { status: 201, headers });
  } catch {
    return Response.json({ error: "Paddle could not prepare checkout. Check the platform billing configuration and retry." }, { status: 502, headers });
  }
}
