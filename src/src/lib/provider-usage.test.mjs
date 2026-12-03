import assert from "node:assert/strict";
import { test } from "node:test";
import { recordProviderUsage } from "./provider-usage.ts";

test("provider usage is appended with unknown cost until a verified cost is supplied", async () => {
  let captured;
  const client = { async query(sql, params) { captured = { sql: String(sql), params }; return { rows: [{ id: "event-1" }] }; } };
  const inserted = await recordProviderUsage(client, "workspace-a", {
    provider: "neon_ai_gateway", service: "llm", metricKey: "completion_tokens",
    quantity: 123, unit: "token", idempotencyKey: "inbound-1:round-0",
    model: "gpt-5-mini", inputTokens: 100, outputTokens: 23,
    metadata: { channel: "whatsapp" },
  });
  assert.equal(inserted, true);
  assert.match(captured.sql, /ON CONFLICT\(workspace_id,provider,idempotency_key\) DO NOTHING/i);
  assert.equal(captured.params[12], "unknown");
  assert.equal(captured.params[10], null);
  assert.equal(captured.params[11], null);
});

test("duplicate provider usage events are idempotently ignored", async () => {
  const client = { async query() { return { rows: [] }; } };
  assert.equal(await recordProviderUsage(client, "workspace-a", {
    provider: "neon_ai_gateway", service: "llm", metricKey: "completion_tokens",
    quantity: 123, unit: "token", idempotencyKey: "same-event",
  }), false);
});

test("provider-reported cost requires a non-negative amount, ISO currency and known source", async () => {
  let captured;
  const client = { async query(sql, params) { captured = { sql: String(sql), params }; return { rows: [{ id: "event-2" }] }; } };
  assert.equal(await recordProviderUsage(client, "workspace-a", {
    provider: "retell", service: "voice", metricKey: "call_minutes",
    quantity: 2, unit: "minute", idempotencyKey: "call-1",
    providerCostAmount: 0.12, currencyCode: "usd",
  }), true);
  assert.equal(captured.params[10], 0.12);
  assert.equal(captured.params[11], "USD");
  assert.equal(captured.params[12], "provider_reported");
  await assert.rejects(() => recordProviderUsage(client, "workspace-a", {
    provider: "retell", service: "voice", metricKey: "call_minutes",
    quantity: 2, unit: "minute", idempotencyKey: "call-2",
    providerCostAmount: -1, currencyCode: "USD",
  }), /valid amount/);
  await assert.rejects(() => recordProviderUsage(client, "workspace-a", {
    provider: "retell", service: "voice", metricKey: "call_minutes",
    quantity: 2, unit: "minute", idempotencyKey: "call-3",
    providerCostAmount: 0.12, currencyCode: "USD", costSource: "unverified",
  }), /valid amount/);
});

test("provider usage rejects unsafe identifiers, invalid token counts and oversized metadata", async () => {
  const client = { async query() { return { rows: [{ id: "unused" }] }; } };
  await assert.rejects(() => recordProviderUsage(client, "workspace-a", {
    provider: "Neon", service: "llm", metricKey: "tokens", quantity: 1, unit: "token", idempotencyKey: "x",
  }), /identity/);
  await assert.rejects(() => recordProviderUsage(client, "workspace-a", {
    provider: "neon", service: "llm", metricKey: "tokens", quantity: 1, unit: "token",
    idempotencyKey: "x", inputTokens: -1,
  }), /quantity/);
  await assert.rejects(() => recordProviderUsage(client, "workspace-a", {
    provider: "neon", service: "llm", metricKey: "tokens", quantity: 1, unit: "token",
    idempotencyKey: "x", metadata: { payload: "x".repeat(9000) },
  }), /metadata/);
});
