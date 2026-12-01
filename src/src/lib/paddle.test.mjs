import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { test } from "node:test";
import { getPaddlePlanForPrice, getPaddlePriceId, verifyPaddleWebhook } from "./paddle.ts";

test("Paddle price mapping only accepts configured catalog price IDs", () => {
  const previous = {
    starter: process.env.PADDLE_PRICE_STARTER,
    pro: process.env.PADDLE_PRICE_PRO,
    business: process.env.PADDLE_PRICE_BUSINESS,
  };
  try {
    process.env.PADDLE_PRICE_STARTER = "pri_12345678901234567890123456";
    process.env.PADDLE_PRICE_PRO = "pri_22345678901234567890123456";
    delete process.env.PADDLE_PRICE_BUSINESS;
    assert.equal(getPaddlePriceId("starter"), process.env.PADDLE_PRICE_STARTER);
    assert.equal(getPaddlePlanForPrice(process.env.PADDLE_PRICE_PRO), "pro");
    assert.equal(getPaddlePlanForPrice("pri_unknown"), null);
    assert.equal(getPaddlePriceId("business"), null);
  } finally {
    for (const [key, value] of Object.entries(previous)) {
      const envKey = "PADDLE_PRICE_" + key.toUpperCase();
      if (value === undefined) delete process.env[envKey];
      else process.env[envKey] = value;
    }
  }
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
  const stale = String(Math.floor(Date.now() / 1000) - 60);
  const signature = createHmac("sha256", secret).update(stale + ":" + body).digest("hex");
  assert.equal(verifyPaddleWebhook(body, "ts=" + stale + ";h1=" + signature, secret), false);
  assert.equal(verifyPaddleWebhook(body, "invalid", secret), false);
});
