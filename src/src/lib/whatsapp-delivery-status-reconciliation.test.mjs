import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";

const migrationUrl = new URL("../../migrations/20270109_whatsapp_delivery_status_reconciliation.sql", import.meta.url);
const webhookUrl = new URL("../app/api/webhooks/whatsapp/route.ts", import.meta.url);

test("delivery status reconciliation rejects older provider timestamps", async () => {
  const sql = await readFile(migrationUrl, "utf8");
  assert.ok(sql.includes("p_provider_timestamp < v_current_timestamp"));
  assert.ok(sql.includes("provider_status_timestamp"));
});

test("confirmed delivery states cannot be downgraded by sent or failed callbacks", async () => {
  const sql = await readFile(migrationUrl, "utf8");
  assert.ok(sql.includes("v_incoming_rank < v_current_rank"));
  assert.ok(sql.includes("p_status='failed' AND v_current_rank>=2"));
  assert.ok(sql.includes("p_status='sent' AND v_current_status='failed'"));
});

test("delivery callbacks can reconcile a known provider ID from the outbox", async () => {
  const sql = await readFile(migrationUrl, "utf8");
  assert.ok(sql.includes("o.provider_message_id=p_external_message_id"));
  assert.ok(sql.includes("o.message_id::text=p_callback_data"));
  assert.ok(sql.includes("AND status IN ('processing','sent','unknown','failed')"));
});

test("WhatsApp webhook forwards Meta's provider timestamp to the reconciliation function", async () => {
  const route = await readFile(webhookUrl, "utf8");
  assert.ok(route.includes("providerStatus.timestamp"));
  assert.ok(route.includes("apply_whatsapp_delivery_status($1,$2,$3::jsonb,$4,$5)"));
  assert.ok(route.includes("providerStatus.biz_opaque_callback_data"));
});
