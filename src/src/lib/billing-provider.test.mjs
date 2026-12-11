import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";

test("billing adapter exposes normalized checkout and webhook verification boundaries", async () => {
  const source = await readFile(new URL("./billing-provider.ts", import.meta.url), "utf8");
  assert.match(source, /export interface BillingProviderAdapter/);
  assert.match(source, /export type BillingPlanKey = "starter" \| "pro" \| "business"/);
  assert.match(source, /export type BillingInterval = "month" \| "year"/);
  assert.doesNotMatch(source, /PaddlePlanKey|PaddleBillingInterval/);
  assert.match(source, /createCheckout\(request: BillingCheckoutRequest\)/);
  assert.match(source, /verifyWebhook\(rawBody: string, signature: string\)/);
  assert.match(source, /isCheckoutConfigured\(request: Pick<BillingCheckoutRequest, "planKey" \| "billingInterval">\)/);
  assert.match(source, /isWebhookConfigured\(\)/);
  assert.match(source, /configured !== "paddle"/);
  assert.match(source, /Stripe is deliberately not enabled/);
});

test("checkout route uses the provider contract and retains workspace checkout reservation", async () => {
  const source = await readFile(new URL("../app/api/billing/checkout/route.ts", import.meta.url), "utf8");
  assert.match(source, /getBillingProvider/);
  assert.match(source, /provider\.createCheckout/);
  assert.match(source, /billing_checkout_attempts/);
  assert.match(source, /CHECKOUT_FINALIZATION_PENDING/);
  assert.doesNotMatch(source, /createPaddleTransaction|getPaddlePriceId/);
});

test("Paddle webhook signature authentication is delegated to the provider boundary", async () => {
  const source = await readFile(new URL("../app/api/webhooks/paddle/route.ts", import.meta.url), "utf8");
  assert.match(source, /getBillingProvider/);
  assert.match(source, /provider\.verifyWebhook/);
  assert.match(source, /provider\.isWebhookConfigured/);
  assert.doesNotMatch(source, /verifyPaddleWebhook|getPaddleConfig/);
});

test("Paddle checkout readiness validates credentials and the selected price without requiring webhook credentials", async () => {
  const source = await readFile(new URL("./billing-provider.ts", import.meta.url), "utf8");
  assert.match(source, /isCheckoutConfigured\(request\)[\s\S]*?getPaddlePriceId\(request\.planKey, request\.billingInterval\)[\s\S]*?Boolean\(config\.apiKey && config\.clientToken && priceId\)/);
  assert.match(source, /isWebhookConfigured\(\)[\s\S]*?Boolean\(getPaddleConfig\(\)\.webhookSecret\)/);
  assert.match(source, /if \(!config\.apiKey \|\| !config\.clientToken\)/);
});

test("checkout route depends on neutral billing contract types", async () => {
  const source = await readFile(new URL("../app/api/billing/checkout/route.ts", import.meta.url), "utf8");
  assert.match(source, /type BillingInterval, type BillingPlanKey/);
  assert.doesNotMatch(source, /PaddleBillingInterval|PaddlePlanKey/);
});

test("checkout route validates the selected plan and interval before reserving a checkout", async () => {
  const source = await readFile(new URL("../app/api/billing/checkout/route.ts", import.meta.url), "utf8");
  assert.match(source, /provider\.isCheckoutConfigured\(\{ planKey, billingInterval \}\)/);
  assert.ok(source.indexOf("provider.isCheckoutConfigured") < source.indexOf("billing_checkout_attempts"));
});
