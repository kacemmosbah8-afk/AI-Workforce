import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";

const migrationUrl = new URL("../../migrations/20270109_whatsapp_delivery_status_reconciliation.sql", import.meta.url);
const webhookUrl = new URL("../app/api/webhooks/whatsapp/route.ts", import.meta.url);

test("delivery status reconciliation rejects older provider timestamps", async () => {
  const sql = await readFile(migrationUrl, "utf8");
  assert.match(sql, /p_provider_timestamp\s*<\s*v_current_timestamp/);
  assert.match(sql, /provider_status_timestamp/);
});

test("confirmed delivery states cannot be downgraded by sent or failed callbacks", async () => {
  const sql = await readFile(migrationUrl, "utf8");
  assert.match(sql, /v_incoming_rank\s*<\s*v_current_rank/);
  assert.match(sql, /p_status\s*=\s*'failed'\s+AND\s+v_current_rank\s*>=\s*2/);
});

test("delivery callbacks can reconcile a known provider ID from the outbox", async () => {
  const sql = await readFile(migrationUrl, "utf8");
  assert.match(sql, /o\.provider_message_id\s*=\s*p_external_message_id/);
  assert.match(sql, /o\.status\s+IN\s*\('processing','sent','unknown','failed'\)/);
});

test("WhatsApp webhook forwards Meta's provider timestamp to the reconciliation function", async () => {
  const route = await readFile(webhookUrl, "utf8");
  assert.match(route, /providerStatus\.timestamp/);
  assert.match(route, /apply_whatsapp_delivery_status\(\$1,\$2,\$3::jsonb,\$4\)/);
});
