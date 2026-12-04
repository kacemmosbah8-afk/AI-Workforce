import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { test } from "node:test";
import {
  getPaddlePlanForPrice,
  getPaddlePriceId,
  isCardRequiredFreeTrialPrice,
  mapPaddleSubscriptionStatus,
  mapPaddleAdjustmentStatus,
  isPaddleAdjustmentAction,
  mapPaddleTransactionStatus,
  subscriptionStatusKeepsPaidPlan,
  verifyPaddleWebhook,
} from "./paddle.ts";

test("Paddle price mapping separates monthly and annual price IDs", () => {
  const keys = [
    "PADDLE_PRICE_STARTER","PADDLE_PRICE_PRO","PADDLE_PRICE_BUSINESS",
    "PADDLE_PRICE_STARTER_ANNUAL","PADDLE_PRICE_PRO_ANNUAL","PADDLE_PRICE_BUSINESS_ANNUAL",
  ];
  const previous = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
  try {
    process.env.PADDLE_PRICE_STARTER = "pri_12345678901234567890123456";
    process.env.PADDLE_PRICE_PRO = "pri_22345678901234567890123456";
    process.env.PADDLE_PRICE_STARTER_ANNUAL = "pri_32345678901234567890123456";
    delete process.env.PADDLE_PRICE_BUSINESS;
    delete process.env.PADDLE_PRICE_PRO_ANNUAL;
    delete process.env.PADDLE_PRICE_BUSINESS_ANNUAL;
    assert.equal(getPaddlePriceId("starter", "month"), process.env.PADDLE_PRICE_STARTER);
    assert.equal(getPaddlePriceId("starter", "year"), process.env.PADDLE_PRICE_STARTER_ANNUAL);
    assert.deepEqual(getPaddlePlanForPrice(process.env.PADDLE_PRICE_PRO), { planKey: "pro", billingInterval: "month" });
    assert.deepEqual(getPaddlePlanForPrice(process.env.PADDLE_PRICE_STARTER_ANNUAL), { planKey: "starter", billingInterval: "year" });
    assert.equal(getPaddlePlanForPrice("pri_unknown"), null);
    assert.equal(getPaddlePriceId("business"), null);
  } finally {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});

test("checkout only accepts a recurring price with a seven-day card-required free trial", () => {
  const base = {
    interval: "month",
    frequency: 1,
    trial_period: { interval: "day", frequency: 7, requires_payment_method: true, has_unit_price: false },
  };
  assert.equal(isCardRequiredFreeTrialPrice(base, "month"), true);
  assert.equal(isCardRequiredFreeTrialPrice({ ...base, trial_period: { ...base.trial_period, requires_payment_method: false } }, "month"), false);
  assert.equal(isCardRequiredFreeTrialPrice({ ...base, trial_period: { ...base.trial_period, frequency: 14 } }, "month"), false);
  assert.equal(isCardRequiredFreeTrialPrice({ ...base, trial_period: { ...base.trial_period, has_unit_price: true } }, "month"), false);
  assert.equal(isCardRequiredFreeTrialPrice(base, "year"), false);
  assert.equal(isCardRequiredFreeTrialPrice({ ...base, interval: "year" }, "year"), true);
});

test("Paddle webhook signature validates raw body and rejects tampering", () => {
  const secret = "pdl_ntfset_test_secret";
  const body = JSON.stringify({ event_id: "evt_test", event_type: "subscription.created" });
  const timestamp = String(Math.floor(Date.now() / 1000));
  const signature = createHmac("sha256", secret).update(timestamp + ":" + body).digest("hex");
  assert.equal(verifyPaddleWebhook(body, "ts=" + timestamp + ";h1=" + signature, secret), true);
  assert.equal(verifyPaddleWebhook(body + " ", "ts=" + timestamp + ";h1=" + signature, secret), false);
  assert.equal(verifyPaddleWebhook(body, "ts=" + timestamp + ";h1=" + signature, "wrong"), false);
});

test("Paddle webhook signature rejects stale timestamps and malformed headers", () => {
  const secret = "pdl_ntfset_test_secret";
  const body = "{}";
  const stale = String(Math.floor(Date.now() / 1000) - 600);
  const recent = String(Math.floor(Date.now() / 1000) - 60);
  const signature = createHmac("sha256", secret).update(stale + ":" + body).digest("hex");
  assert.equal(verifyPaddleWebhook(body, "ts=" + stale + ";h1=" + signature, secret), false);
  const recentSignature = createHmac("sha256", secret).update(recent + ":" + body).digest("hex");
  assert.equal(verifyPaddleWebhook(body, "ts=" + recent + ";h1=" + recentSignature, secret), true);
  assert.equal(verifyPaddleWebhook(body, "invalid", secret), false);
});


test("subscription lifecycle preserves paid access during recovery and pause", () => {
  assert.equal(mapPaddleSubscriptionStatus("subscription.past_due", "past_due"), "past_due");
  assert.equal(mapPaddleSubscriptionStatus("subscription.paused", "paused"), "paused");
  assert.equal(mapPaddleSubscriptionStatus("subscription.resumed", "active"), "active");
  assert.equal(mapPaddleSubscriptionStatus("subscription.trialing", "trialing"), "trialing");
  assert.equal(subscriptionStatusKeepsPaidPlan("past_due"), true);
  assert.equal(subscriptionStatusKeepsPaidPlan("paused"), true);
  assert.equal(subscriptionStatusKeepsPaidPlan("trialing"), true);
});

test("only confirmed cancellation or expiry returns a workspace to the free plan", () => {
  assert.equal(mapPaddleSubscriptionStatus("subscription.canceled", "canceled"), "cancelled");
  assert.equal(mapPaddleSubscriptionStatus("subscription.expired", "expired"), "expired");
  assert.equal(subscriptionStatusKeepsPaidPlan("cancelled"), false);
  assert.equal(subscriptionStatusKeepsPaidPlan("expired"), false);
  assert.equal(mapPaddleSubscriptionStatus("subscription.updated", "unknown"), null);
});


test("Paddle refund and reversal events are recorded as terminal transaction states", () => {
  assert.equal(mapPaddleTransactionStatus("transaction.refunded", "completed"), "refunded");
  assert.equal(mapPaddleTransactionStatus("transaction.reversed", "completed"), "reversed");
  assert.equal(mapPaddleTransactionStatus("transaction.payment_failed", "failed"), "failed");
  assert.equal(mapPaddleTransactionStatus("transaction.updated", "refunded"), "refunded");
  assert.equal(mapPaddleTransactionStatus("transaction.updated", "unknown"), null);
});


test("Paddle adjustment actions and approval states are normalized", () => {
  assert.equal(isPaddleAdjustmentAction("refund"), true);
  assert.equal(isPaddleAdjustmentAction("chargeback"), true);
  assert.equal(isPaddleAdjustmentAction("chargeback_reverse"), true);
  assert.equal(isPaddleAdjustmentAction("unknown"), false);
  assert.equal(mapPaddleAdjustmentStatus("pending_approval"), "pending_approval");
  assert.equal(mapPaddleAdjustmentStatus("approved"), "approved");
  assert.equal(mapPaddleAdjustmentStatus("rejected"), "rejected");
  assert.equal(mapPaddleAdjustmentStatus("unknown"), null);
});
