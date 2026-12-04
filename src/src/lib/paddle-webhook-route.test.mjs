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


test("webhook route explicitly accepts refund and reversal event types", () => {
  assert.match(route, /"transaction\.refunded"/);
  assert.match(route, /"transaction\.reversed"/);
  assert.match(route, /mapPaddleTransactionStatus\(eventType, data\.status\)/);
});


test("billing event audit stores a minimized Paddle event summary, not the raw payload", () => {
  assert.match(route, /JSON\.stringify\(summarizePaddleEvent\(event\)\)/);
  assert.doesNotMatch(route, /JSON\.stringify\(event\)/);
});
