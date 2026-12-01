import { pool } from "@/lib/db";
import { getPaddlePlanForPrice, getPaddleConfig, verifyPaddleWebhook } from "@/lib/paddle";

export const runtime = "nodejs";
export const maxDuration = 30;
const headers = { "Cache-Control": "no-store" };
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function isoOrNull(value: unknown) {
  if (typeof value !== "string") return null;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date.toISOString() : null;
}

function mapSubscriptionStatus(eventType: string, status: unknown) {
  if (eventType === "subscription.canceled") return "cancelled";
  if (eventType === "subscription.paused") return "paused";
  if (eventType === "subscription.resumed" || eventType === "subscription.activated") return "active";
  if (eventType === "subscription.past_due") return "past_due";
  if (eventType === "subscription.trialing") return "trialing";
  if (status === "active" || status === "trialing" || status === "past_due" || status === "paused") return status;
  if (status === "canceled" || status === "cancelled") return "cancelled";
  return null;
}

export async function POST(request: Request) {
  const config = getPaddleConfig();
  if (!config.webhookSecret) return Response.json({ error: "Webhook is not configured." }, { status: 503, headers });

  const declared = Number(request.headers.get("content-length") || 0);
  if (declared > 1_000_000) return Response.json({ error: "Payload too large." }, { status: 413, headers });
  const raw = await request.text();
  if (new TextEncoder().encode(raw).byteLength > 1_000_000) {
    return Response.json({ error: "Payload too large." }, { status: 413, headers });
  }

  const signature = request.headers.get("paddle-signature") || "";
  if (!verifyPaddleWebhook(raw, signature, config.webhookSecret)) {
    return Response.json({ error: "Invalid webhook signature." }, { status: 401, headers });
  }

  let event: any;
  try { event = JSON.parse(raw); }
  catch { return Response.json({ error: "Invalid JSON payload." }, { status: 400, headers }); }

  const eventId = typeof event?.event_id === "string" ? event.event_id : "";
  const eventType = typeof event?.event_type === "string" ? event.event_type : "";
  const data = event?.data || {};
  const supported = new Set([
    "subscription.created",
    "subscription.activated",
    "subscription.past_due",
    "subscription.trialing",
    "subscription.updated",
    "subscription.canceled",
    "subscription.paused",
    "subscription.resumed",
  ]);
  if (!eventId || eventId.length > 120 || !supported.has(eventType)) {
    return Response.json({ received: true, ignored: true }, { headers });
  }

  const subscriptionId = typeof data.id === "string" ? data.id : "";
  const customerId = typeof data.customer_id === "string" ? data.customer_id : "";
  if (!subscriptionId.startsWith("sub_") || !customerId.startsWith("ctm_")) {
    return Response.json({ received: true, ignored: true, reason: "invalid_subscription_payload" }, { headers });
  }

  const customData = data.custom_data || {};
  let workspaceId = String(customData.workspace_id || "");
  let ownerUserId = String(customData.owner_user_id || "");
  if (!uuid.test(workspaceId) || !uuid.test(ownerUserId)) {
    const resolved = await pool.query(
      "select workspace_id,owner_user_id from public.resolve_paddle_subscription_workspace($1)",
      [subscriptionId],
    );
    workspaceId = String(resolved.rows[0]?.workspace_id || "");
    ownerUserId = String(resolved.rows[0]?.owner_user_id || "");
  }
  if (!uuid.test(workspaceId) || !uuid.test(ownerUserId)) {
    return Response.json({ received: true, ignored: true, reason: "missing_workspace_context" }, { headers });
  }

  const priceId = String(data.items?.[0]?.price?.id || data.items?.[0]?.price_id || "");
  const customPlanKey = ["starter", "pro", "business"].includes(String(customData.plan_key))
    ? String(customData.plan_key)
    : null;
  const planKey = getPaddlePlanForPrice(priceId) || customPlanKey;
  const status = mapSubscriptionStatus(eventType, data.status);
  if (!status) return Response.json({ received: true, ignored: true, reason: "unsupported_subscription_status" }, { headers });
  const occurredAt = isoOrNull(event.occurred_at) || new Date().toISOString();

  const client = await pool.connect();
  try {
    await client.query("begin");
    await client.query(
      "select set_config('app.workspace_id',$1,true),set_config('app.user_id',$2,true)",
      [workspaceId, ownerUserId],
    );
    const workspace = await client.query(
      "select id,owner_user_id from public.workspaces where id=$1 and deleted_at is null limit 1",
      [workspaceId],
    );
    if (!workspace.rows[0] || String(workspace.rows[0].owner_user_id) !== ownerUserId) {
      await client.query("rollback");
      return Response.json({ received: true, ignored: true, reason: "workspace_context_mismatch" }, { headers });
    }

    const logged = await client.query(
      `insert into public.billing_events(workspace_id,provider,provider_event_id,event_type,payload,status)
       values($1,'paddle',$2,$3,$4::jsonb,'received')
       on conflict(provider,provider_event_id) do nothing
       returning id`,
      [workspaceId, eventId, eventType, JSON.stringify(event)],
    );
    if (!logged.rows[0]) {
      await client.query("commit");
      return Response.json({ received: true, duplicate: true }, { headers });
    }

    if (!planKey) throw new Error("Paddle price ID is not mapped to an active plan.");

    const plan = await client.query(
      "select id,plan_key from public.plans where plan_key=$1 and is_active=true limit 1",
      [planKey],
    );
    const freePlan = await client.query(
      "select id from public.plans where plan_key='free' and is_active=true limit 1",
    );
    if (!plan.rows[0] || !freePlan.rows[0]) throw new Error("Billing plan catalog is incomplete.");

    const targetPlanId = ["cancelled", "expired", "paused"].includes(status)
      ? freePlan.rows[0].id
      : plan.rows[0].id;
    const currentPeriod = data.current_billing_period || {};
    const scheduledChange = data.scheduled_change || {};
    const nextBilledAt = isoOrNull(data.next_billed_at);

    const subscriptionSaved = await client.query(
      `insert into public.subscriptions
        (workspace_id,plan_id,status,provider,provider_subscription_id,provider_customer_id,
         provider_price_id,current_period_start,current_period_end,cancel_at_period_end,next_billed_at,
         last_payment_at,provider_event_occurred_at,provider_event_id,updated_at)
       values($1,$2,$3,'paddle',$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,now())
       on conflict(workspace_id) do update set
         plan_id=excluded.plan_id,
         status=excluded.status,
         provider='paddle',
         provider_subscription_id=excluded.provider_subscription_id,
         provider_customer_id=excluded.provider_customer_id,
         provider_price_id=excluded.provider_price_id,
         current_period_start=excluded.current_period_start,
         current_period_end=excluded.current_period_end,
         cancel_at_period_end=excluded.cancel_at_period_end,
         next_billed_at=excluded.next_billed_at,
         last_payment_at=coalesce(excluded.last_payment_at,public.subscriptions.last_payment_at),
         provider_event_occurred_at=excluded.provider_event_occurred_at,
         provider_event_id=excluded.provider_event_id,
         updated_at=now()
       where public.subscriptions.provider_event_occurred_at is null
          or public.subscriptions.provider_event_occurred_at<=excluded.provider_event_occurred_at
       returning id`,
      [
        workspaceId,
        targetPlanId,
        status,
        subscriptionId,
        customerId,
        priceId || null,
        isoOrNull(currentPeriod.starts_at),
        isoOrNull(currentPeriod.ends_at),
        scheduledChange.action === "cancel",
        nextBilledAt,
        isoOrNull(data.previously_billed_at),
        occurredAt,
        eventId,
      ],
    );

    if (subscriptionSaved.rowCount > 0) {
      await client.query(
        "update public.workspaces set plan_key=$1,updated_at=now() where id=$2",
        [["cancelled", "expired", "paused"].includes(status) ? "free" : planKey, workspaceId],
      );
    }
    await client.query(
      "update public.billing_events set status='processed',processed_at=now() where id=$1",
      [logged.rows[0].id],
    );
    await client.query("commit");
    return Response.json({ received: true, processed: true }, { headers });
  } catch {
    await client.query("rollback").catch(() => undefined);
    return Response.json({ error: "Billing event processing failed." }, { status: 500, headers });
  } finally {
    client.release();
  }
}
