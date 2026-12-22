import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";

const migration = await readFile(new URL("../../migrations/20270111_resend_email_message_correlation.sql", import.meta.url), "utf8");
const route = await readFile(new URL("../app/api/webhooks/email/route.ts", import.meta.url), "utf8");
const sender = await readFile(new URL("./whatsapp-send.ts", import.meta.url), "utf8");

test("Resend send requests include a non-sensitive durable message UUID tag", () => {
  assert.match(sender, /name: "aiw_message_id"/);
  assert.match(sender, /value: usageEventKey \|\| randomUUID\(\)/);
  assert.match(route, /tag\?\.name==="aiw_message_id"/);
});

test("Resend webhooks can resolve a message before its provider email ID was persisted", () => {
  assert.match(migration, /p_internal_message_id text/);
  assert.match(migration, /m\.id=p_internal_message_id::uuid/);
  assert.match(migration, /SET workspace_id=v_workspace_id,message_id=v_message_id/);
  assert.match(migration, /IF v_message_id IS NULL THEN\s+RETURN false/);
});

test("an early event remains retryable and a duplicate event is attached once the message is known", () => {
  assert.match(migration, /ON CONFLICT\(provider_event_id\) DO NOTHING/);
  assert.match(migration, /SELECT message_id INTO v_existing_message_id/);
  assert.match(migration, /provider_event_id=p_provider_event_id AND message_id IS NULL/);
  assert.match(migration, /Keep the event for correlation on Resend's retry/);
});

test("a webhook that wins the race can safely reconcile the shared outbox", () => {
  assert.match(migration, /UPDATE public\.whatsapp_outbox/);
  assert.match(migration, /provider_message_id=p_provider_email_id/);
  assert.match(migration, /processing_token=NULL/);
  assert.ok(route.includes("apply_resend_email_event($1,$2,$3,$4::timestamptz,$5)"));
});
