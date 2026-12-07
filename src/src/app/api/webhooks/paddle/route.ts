import { pool } from "@/lib/db";
import { getPaddlePlanForPrice, mapPaddleSubscriptionStatus, mapPaddleTransactionStatus, mapPaddleAdjustmentStatus, isPaddleAdjustmentAction, subscriptionStatusKeepsPaidPlan, type PaddleBillingInterval } from "@/lib/paddle";
import { getBillingProvider } from "@/lib/billing-provider";

export const runtime = "nodejs";
export const maxDuration = 30;
const headers = { "Cache-Control": "no-store" };
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function isoOrNull(value: unknown) {
  if (typeof value !== "string") return null;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date.toISOString() : null;
}

function summarizePaddleEvent(event: any) {
  const data = event?.data || {};
  return {
    event_id: event?.event_id || null,
    event_type: event?.event_type || null,
    occurred_at: event?.occurred_at || null,
    entity_id: data.id || null,
    status: data.status || null,
    customer_id: data.customer_id || null,
    subscription_id: data.subscription_id || null,
    plan_key: data.custom_data?.plan_key || null,
    price_ids: Array.isArray(data.items)
      ? data.items.map((item: any) => item?.price?.id || item?.price_id).filter((value: unknown) => typeof value === "string").slice(0, 10)
      : [],
    currency_code: data.currency_code || null,
    totals: data.totals || data.details?.totals || null,
    action: data.action || null,
    reason: data.reason || null,
    transaction_id: data.transaction_id || null,
    invoice_number: data.invoice_number || null,
  };
}

async function processTransactionEvent(event: any, eventId: string, eventType: string, data: any) {
  const transactionId = typeof data.id === "string" ? data.id : "";
  const customerId = typeof data.customer_id === "string" ? data.customer_id : "";
  const subscriptionId = typeof data.subscription_id === "string" ? data.subscription_id : "";
  if (!transactionId.startsWith("txn_") || !customerId.startsWith("ctm_")) {
    return Response.json({ received: true, ignored: true, reason: "invalid_transaction_payload" }, { headers });
  }

  const customData = data.custom_data || {};
  let workspaceId = String(customData.workspace_id || "");
  let ownerUserId = String(customData.owner_user_id || "");
  if ((!uuid.test(workspaceId) || !uuid.test(ownerUserId)) && subscriptionId.startsWith("sub_")) {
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

  const status = mapPaddleTransactionStatus(eventType, data.status);
  if (!status) return Response.json({ received: true, ignored: true, reason: "unsupported_transaction_status" }, { headers });
  const occurredAt = isoOrNull(event.occurred_at) || new Date().toISOString();
  const totals = data.details?.totals || {};
  const numericOrNull = (value: unknown) => {
    if (typeof value !== "string" && typeof value !== "number") return null;
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  };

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
      [workspaceId, eventId, eventType, JSON.stringify(summarizePaddleEvent(event))],
    );
    if (!logged.rows[0]) {
      await client.query("commit");
      return Response.json({ received: true, duplicate: true }, { headers });
    }

    const transactionWrite = await client.query(
      `insert into public.billing_transactions
        (workspace_id,provider,provider_transaction_id,provider_subscription_id,provider_customer_id,
         status,currency_code,subtotal_amount,tax_amount,total_amount,invoice_number,invoice_url,receipt_url,
         billed_at,completed_at,provider_event_occurred_at,provider_event_id,payload,updated_at)
       values($1,'paddle',$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17::jsonb,now())
       on conflict(provider,provider_transaction_id) do update set
         provider_subscription_id=excluded.provider_subscription_id,
         provider_customer_id=excluded.provider_customer_id,
         status=excluded.status,
         currency_code=excluded.currency_code,
         subtotal_amount=excluded.subtotal_amount,
         tax_amount=excluded.tax_amount,
         total_amount=excluded.total_amount,
         invoice_number=excluded.invoice_number,
         invoice_url=excluded.invoice_url,
         receipt_url=excluded.receipt_url,
         billed_at=coalesce(excluded.billed_at,public.billing_transactions.billed_at),
         completed_at=coalesce(excluded.completed_at,public.billing_transactions.completed_at),
         provider_event_occurred_at=excluded.provider_event_occurred_at,
         provider_event_id=excluded.provider_event_id,
         payload=excluded.payload,
         updated_at=now()
       where public.billing_transactions.workspace_id=excluded.workspace_id
          and (public.billing_transactions.provider_event_occurred_at is null
            or public.billing_transactions.provider_event_occurred_at<=excluded.provider_event_occurred_at)`,
      [
        workspaceId,
        transactionId,
        subscriptionId || null,
        customerId,
        status,
        typeof data.currency_code === "string" ? data.currency_code : null,
        numericOrNull(totals.subtotal),
        numericOrNull(totals.tax),
        numericOrNull(totals.grand_total),
        typeof data.invoice_number === "string" ? data.invoice_number : null,
        typeof data.invoice_url === "string" ? data.invoice_url : null,
        typeof data.receipt_url === "string" ? data.receipt_url : null,
        isoOrNull(data.billed_at),
        isoOrNull(data.completed_at) || (["completed","paid"].includes(status) ? occurredAt : null),
        occurredAt,
        eventId,
        JSON.stringify(summarizePaddleEvent(event)),
      ],
    );

    // A stale event can be logged for audit, but it must not mutate checkout state
    // when the transaction ledger rejected it due to event ordering.
    if ((transactionWrite.rowCount || 0) > 0 && ["completed","paid"].includes(status)) {
      await client.query(
        `update public.billing_checkout_attempts
            set status='paid',updated_at=now()
          where workspace_id=$1 and provider_transaction_id=$2 and status in ('creating','ready')`,
        [workspaceId, transactionId],
      );
    } else if ((transactionWrite.rowCount || 0) > 0 && ["failed","cancelled"].includes(status)) {
      await client.query(
        `update public.billing_checkout_attempts
            set status='failed',updated_at=now()
          where workspace_id=$1 and provider_transaction_id=$2 and status in ('creating','ready')`,
        [workspaceId, transactionId],
      );
    }

    if ((transactionWrite.rowCount || 0) > 0 && subscriptionId.startsWith("sub_") && ["completed","paid"].includes(status)) {
      await client.query(
        "update public.subscriptions set last_payment_at=GREATEST(COALESCE(last_payment_at,'-infinity'::timestamptz),$1::timestamptz),updated_at=now() where workspace_id=$2 and provider='paddle' and provider_subscription_id=$3",
        [isoOrNull(data.completed_at) || occurredAt, workspaceId, subscriptionId],
      );
    } else if ((transactionWrite.rowCount || 0) > 0 && subscriptionId.startsWith("sub_") && ["failed","past_due"].includes(status)) {
      // Keep the paid plan during Paddle's recovery/grace period. Access is
      // downgraded only when Paddle later confirms cancellation or expiry.
      await client.query(
        `update public.subscriptions
            set status='past_due',provider_event_occurred_at=$1,provider_event_id=$2,updated_at=now()
          where workspace_id=$3 and provider='paddle' and provider_subscription_id=$4
            and status not in ('cancelled','expired','paused')
            and (provider_event_occurred_at is null or provider_event_occurred_at<=$1)`,
        [occurredAt,eventId,workspaceId,subscriptionId],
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
    return Response.json({ error: "Billing transaction event processing failed." }, { status: 500, headers });
  } finally {
    client.release();
  }
}


async function processAdjustmentEvent(event: any, eventId: string, eventType: string, data: any) {
  const adjustmentId = typeof data.id === "string" ? data.id : "";
  const transactionId = typeof data.transaction_id === "string" ? data.transaction_id : "";
  const subscriptionId = typeof data.subscription_id === "string" ? data.subscription_id : "";
  const customerId = typeof data.customer_id === "string" ? data.customer_id : "";
  const action = data.action;
  const status = mapPaddleAdjustmentStatus(data.status);
  if (!adjustmentId.startsWith("adj_") || !transactionId.startsWith("txn_") ||
      !isPaddleAdjustmentAction(action) || !status) {
    return Response.json({ received: true, ignored: true, reason: "invalid_adjustment_payload" }, { headers });
  }

  const resolved = await pool.query(
    "select workspace_id,owner_user_id from public.resolve_paddle_adjustment_workspace($1,$2)",
    [transactionId, subscriptionId || null],
  );
  const workspaceId = String(resolved.rows[0]?.workspace_id || "");
  const ownerUserId = String(resolved.rows[0]?.owner_user_id || "");
  if (!uuid.test(workspaceId) || !uuid.test(ownerUserId)) {
    return Response.json({ received: true, ignored: true, reason: "missing_adjustment_workspace" }, { headers });
  }

  const occurredAt = isoOrNull(event.occurred_at) || new Date().toISOString();
  const totals = data.totals && typeof data.totals === "object" ? data.totals : {};
  const totalValue = typeof totals.total === "string" || typeof totals.total === "number" ? Number(totals.total) : null;
  const totalAmount = totalValue !== null && Number.isFinite(totalValue) ? totalValue : null;
  const items = Array.isArray(data.items) ? data.items.slice(0, 50).map((item: any) => ({
    type: typeof item?.type === "string" ? item.type : null,
    amount: typeof item?.amount === "string" || typeof item?.amount === "number" ? String(item.amount) : null,
    item_id: typeof item?.item_id === "string" ? item.item_id : null,
  })) : [];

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
      [workspaceId,eventId,eventType,JSON.stringify(summarizePaddleEvent(event))],
    );
    if (!logged.rows[0]) {
      await client.query("commit");
      return Response.json({ received: true, duplicate: true }, { headers });
    }

    await client.query(
      `insert into public.billing_adjustments
        (workspace_id,provider,provider_adjustment_id,provider_transaction_id,provider_subscription_id,
         provider_customer_id,action,status,reason,currency_code,total_amount,totals,items,
         provider_event_occurred_at,provider_event_id,updated_at)
       values($1,'paddle',$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::jsonb,$12::jsonb,$13,$14,now())
       on conflict(provider,provider_adjustment_id) do update set
         provider_transaction_id=excluded.provider_transaction_id,
         provider_subscription_id=excluded.provider_subscription_id,
         provider_customer_id=excluded.provider_customer_id,
         action=excluded.action,status=excluded.status,reason=excluded.reason,
         currency_code=excluded.currency_code,total_amount=excluded.total_amount,
         totals=excluded.totals,items=excluded.items,
         provider_event_occurred_at=excluded.provider_event_occurred_at,
         provider_event_id=excluded.provider_event_id,updated_at=now()
       where public.billing_adjustments.workspace_id=excluded.workspace_id
          and (public.billing_adjustments.provider_event_occurred_at is null
            or public.billing_adjustments.provider_event_occurred_at<=excluded.provider_event_occurred_at)`,
      [
        workspaceId,adjustmentId,transactionId,subscriptionId || null,customerId || null,
        action,status,typeof data.reason === "string" ? data.reason.slice(0,500) : null,
        typeof data.currency_code === "string" && /^[A-Z]{3}$/.test(data.currency_code) ? data.currency_code : null,
        totalAmount,JSON.stringify(totals),JSON.stringify(items),occurredAt,eventId,
      ],
    );
    await client.query(
      "update public.billing_events set status='processed',processed_at=now() where id=$1",
      [logged.rows[0].id],
    );
    await client.query("commit");
    return Response.json({ received: true, processed: true }, { headers });
  } catch {
    await client.query("rollback").catch(() => undefined);
    return Response.json({ error: "Billing adjustment event processing failed." }, { status: 500, headers });
  } finally {
    client.release();
  }
}

export async function POST(request: Request) {
  let provider;
  try { provider = getBillingProvider(); }
  catch { return Response.json({ error: "Webhook provider is not enabled." }, { status: 503, headers }); }
  if (!provider.isWebhookConfigured()) return Response.json({ error: "Webhook is not configured." }, { status: 503, headers });

  const declared = Number(request.headers.get("content-length") || 0);
  if (declared > 1_000_000) return Response.json({ error: "Payload too large." }, { status: 413, headers });
  const raw = await request.text();
  if (new TextEncoder().encode(raw).byteLength > 1_000_000) {
    return Response.json({ error: "Payload too large." }, { status: 413, headers });
  }

  const signature = request.headers.get("paddle-signature") || "";
  if (!provider.verifyWebhook(raw, signature)) {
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
    "subscription.expired",
    "subscription.paused",
    "subscription.resumed",
    "transaction.created",
    "transaction.ready",
    "transaction.billed",
    "transaction.paid",
    "transaction.completed",
    "transaction.payment_failed",
    "transaction.past_due",
    "transaction.canceled",
    "transaction.updated",
    "adjustment.created",
    "adjustment.updated",
  ]);
  if (!eventId || eventId.length > 120 || !supported.has(eventType)) {
    return Response.json({ received: true, ignored: true }, { headers });
  }
  if (eventType.startsWith("transaction.")) {
    return processTransactionEvent(event, eventId, eventType, data);
  }
  if (eventType.startsWith("adjustment.")) {
    return processAdjustmentEvent(event, eventId, eventType, data);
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
  const mappedPrice = priceId ? getPaddlePlanForPrice(priceId) : null;
  const customPlanKey = ["starter", "pro", "business"].includes(String(customData.plan_key))
    ? String(customData.plan_key)
    : null;
  const planKey = mappedPrice?.planKey || customPlanKey;
  const customInterval = ["month", "year"].includes(String(customData.billing_interval))
    ? String(customData.billing_interval) as PaddleBillingInterval
    : "month";
  const billingInterval = mappedPrice?.billingInterval || customInterval;
  const status = mapPaddleSubscriptionStatus(eventType, data.status);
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
      [workspaceId, eventId, eventType, JSON.stringify(summarizePaddleEvent(event))],
    );
    if (!logged.rows[0]) {
      await client.query("commit");
      return Response.json({ received: true, duplicate: true }, { headers });
    }

    const keepsPaidPlan = subscriptionStatusKeepsPaidPlan(status);
    if (keepsPaidPlan && !planKey) throw new Error("Paddle price ID is not mapped to an active plan.");
    const effectivePlanKey = keepsPaidPlan ? planKey : "free";
    const plan = await client.query(
      "select id,plan_key from public.plans where plan_key=$1 and is_active=true limit 1",
      [effectivePlanKey],
    );
    if (!plan.rows[0]) throw new Error("Billing plan catalog is incomplete.");
    const targetPlanId = plan.rows[0].id;
    const currentPeriod = data.current_billing_period || {};
    const scheduledChange = data.scheduled_change || {};
    const nextBilledAt = isoOrNull(data.next_billed_at);
    const trialEndsAt = status === "trialing" ? nextBilledAt : null;

    const subscriptionSaved = await client.query(
      `insert into public.subscriptions
        (workspace_id,plan_id,status,provider,provider_subscription_id,provider_customer_id,
         provider_price_id,billing_interval,trial_ends_at,current_period_start,current_period_end,
         cancel_at_period_end,next_billed_at,last_payment_at,provider_event_occurred_at,provider_event_id,updated_at)
       values($1,$2,$3,'paddle',$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,now())
       on conflict(workspace_id) do update set
         plan_id=excluded.plan_id,
         status=excluded.status,
         provider='paddle',
         provider_subscription_id=excluded.provider_subscription_id,
         provider_customer_id=excluded.provider_customer_id,
         provider_price_id=excluded.provider_price_id,
         billing_interval=excluded.billing_interval,
         trial_ends_at=excluded.trial_ends_at,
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
        billingInterval,
        trialEndsAt,
        isoOrNull(currentPeriod.starts_at),
        isoOrNull(currentPeriod.ends_at),
        scheduledChange.action === "cancel",
        nextBilledAt,
        isoOrNull(data.previously_billed_at),
        occurredAt,
        eventId,
      ],
    );

    if (subscriptionSaved.rows.length > 0) {
      await client.query(
        "update public.workspaces set plan_key=$1,updated_at=now() where id=$2",
        [subscriptionStatusKeepsPaidPlan(status) ? planKey : "free", workspaceId],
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
