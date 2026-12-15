import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";

const migration = await readFile(new URL("../../migrations/20270108_whatsapp_outbox_lease_fencing.sql", import.meta.url), "utf8");
const worker = await readFile(new URL("./whatsapp-outbox.ts", import.meta.url), "utf8");

test("outbound outbox claims return a fresh processing token", () => {
  assert.match(migration, /ADD COLUMN IF NOT EXISTS processing_token uuid/i);
  assert.match(migration, /processing_token=gen_random_uuid\(\)/i);
  assert.match(migration, /RETURNING o\.id,o\.workspace_id,w\.owner_user_id,c\.id,m\.id,m\.content,o\.attempt_count,o\.processing_token/i);
});

test("outbound worker state transitions require the active, unexpired lease token", () => {
  assert.match(worker, /status='processing' and processing_token=\$3[\s\S]{0,180}processing_started_at >= clock_timestamp\(\)-interval '5 minutes'/i);
  assert.match(worker, /processing_token=null/i);
  assert.match(worker, /if \(owned\.rowCount !== 1\) throw new Error\("outbox_lease_lost"\)/);
  assert.match(worker, /if \(!updated\.rowCount\) \{[\s\S]{0,80}return "lease_lost"/);
});

test("provider acceptance IDs are persisted on unknown outcomes for later reconciliation", () => {
  assert.match(worker, /provider_message_id=coalesce\(\$6,provider_message_id\)/);
  assert.match(worker, /external_message_id=coalesce\(\$5,external_message_id\)/);
  assert.match(worker, /provider_accepted_usage_persistence_failed/);
  assert.match(worker, /recordFailure\(client, item, "unknown", "provider_accepted_local_confirmation_failed", delivery\.id\)/);
});

test("provider-accepted but unconfirmed outcomes are never automatically retried", () => {
  assert.match(worker, /provider_accepted_local_confirmation_failed/);
  assert.match(worker, /provider_response_ambiguous/);
  assert.match(worker, /recordFailure\(client, item, "unknown"/);
});
