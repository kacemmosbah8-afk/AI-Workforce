import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";

test("all outbound channels share the plan message allowance", async () => {
  const sql = await readFile(new URL("../../migrations/20270102_shared_outbound_message_quota.sql", import.meta.url), "utf8");
  assert.match(sql, /outbound_messages_per_month/);
  assert.match(sql, /whatsapp_messages_per_month/);
  assert.match(sql, /channel_usage_backfill/);
  assert.match(sql, /coalesce\(\(limits->>'whatsapp_messages_per_month'\)::bigint,0\)/);
  assert.match(sql, /RAISE EXCEPTION 'Shared outbound message quota missing/);
});
