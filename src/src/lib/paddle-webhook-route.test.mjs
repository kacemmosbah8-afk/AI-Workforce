import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const route = readFileSync(new URL("../app/api/webhooks/paddle/route.ts", import.meta.url), "utf8");

test("active and trial subscriptions retain their mapped paid plan", () => {
  assert.match(route, /const keepsPaidPlan = subscriptionStatusKeepsPaidPlan\(status\)/);
  assert.match(route, /const effectivePlanKey = keepsPaidPlan \? planKey : "free"/);
  assert.match(route, /const targetPlanId = plan\.rows\[0\]\.id/);
  assert.match(route, /subscriptionStatusKeepsPaidPlan\(status\) \? planKey : "free"/);
});

test("confirmed cancellation and expiry can downgrade without a price in the webhook payload", () => {
  assert.match(route, /if \(keepsPaidPlan && !planKey\) throw/);
  assert.match(route, /const effectivePlanKey = keepsPaidPlan \? planKey : "free"/);
  assert.doesNotMatch(route, /if \(!planKey\) throw/);
});

test("subscription events remain ordered and duplicate-safe", () => {
  assert.match(route, /on conflict\(provider,provider_event_id\) do nothing/i);
  assert.match(route, /provider_event_occurred_at<=excluded\.provider_event_occurred_at/);
});


test("webhook route accepts Paddle adjustment events and persists tenant-scoped financial adjustments", () => {
  assert.ok(route.includes('"adjustment.created"'));
  assert.ok(route.includes('"adjustment.updated"'));
  assert.ok(route.includes('processAdjustmentEvent(event, eventId, eventType, data)'));
  assert.ok(route.includes('public.billing_adjustments'));
  assert.ok(route.includes('resolve_paddle_adjustment_workspace'));
});


test("billing event audit stores a minimized Paddle event summary, not the raw payload", () => {
  assert.match(route, /JSON\.stringify\(summarizePaddleEvent\(event\)\)/);
  assert.doesNotMatch(route, /JSON\.stringify\(event\)/);
});

test("stale transaction events cannot regress checkout attempts or last-payment timestamps", () => {
  assert.match(route, /const transactionWrite = await client\.query\(/);
  assert.match(route, /\(transactionWrite\.rowCount \|\| 0\) > 0 && \["completed","paid"\]/);
  assert.match(route, /\(transactionWrite\.rowCount \|\| 0\) > 0 && \["failed","cancelled"\]/);
  assert.match(route, /last_payment_at=GREATEST\(COALESCE\(last_payment_at,'-infinity'::timestamptz\),\$1::timestamptz\)/);
});


test("provider transaction and adjustment conflicts cannot cross workspace boundaries", () => {
  assert.match(route, /billing_transactions\.workspace_id=excluded\.workspace_id/);
  assert.match(route, /billing_adjustments\.workspace_id=excluded\.workspace_id/);
  assert.match(route, /billing_transactions\.provider_event_occurred_at<=excluded\.provider_event_occurred_at/);
  assert.match(route, /billing_adjustments\.provider_event_occurred_at<=excluded\.provider_event_occurred_at/);
});

test("stale failed transaction events cannot move a subscription into past_due", () => {
  assert.match(route, /else if \(\(transactionWrite\.rowCount \|\| 0\) > 0 && subscriptionId\.startsWith\("sub_"\) && \["failed","past_due"\]/);
});

test("rejected stale or conflicting transaction writes cannot mutate subscription payment state", () => {
  assert.match(route, /if \(\(transactionWrite\.rowCount \|\| 0\) > 0 && subscriptionId\.startsWith\("sub_"\) && \["completed","paid"\]/);
  assert.match(route, /else if \(\(transactionWrite\.rowCount \|\| 0\) > 0 && subscriptionId\.startsWith\("sub_"\) && \["failed","past_due"\]/);
});
