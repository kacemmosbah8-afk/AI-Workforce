import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";

const migration = await readFile(new URL("../../migrations/20270110_resend_email_event_ledger.sql", import.meta.url), "utf8");
const route = await readFile(new URL("../app/api/webhooks/email/route.ts", import.meta.url), "utf8");

test("Resend email delivery events are stored in an idempotent provider event ledger", () => {
  assert.match(migration, /CREATE TABLE IF NOT EXISTS public\.resend_email_events/i);
  assert.match(migration, /provider_event_id text NOT NULL UNIQUE/i);
  assert.match(migration, /ON CONFLICT\(provider_event_id\) DO NOTHING/i);
  assert.match(migration, /GRANT EXECUTE ON FUNCTION public\.apply_resend_email_event\(text,text,text,timestamptz\) TO aiw_app/i);
});

test("Resend events are correlated only with outbound messages on email channel accounts", () => {
  assert.match(migration, /m\.direction='outbound'/i);
  assert.match(migration, /m\.external_message_id=p_provider_email_id/i);
  assert.match(migration, /ca\.channel='email'/i);
  assert.match(migration, /FOREIGN KEY\(workspace_id,message_id\)/i);
});

test("delivery, bounce, delay, complaint and engagement events have distinct handling", () => {
  for (const type of ["email.sent","email.delivered","email.delivery_delayed","email.bounced","email.complained","email.opened","email.clicked","email.failed","email.suppressed"]) {
    assert.ok(migration.includes(type), "missing event type " + type);
  }
  assert.match(migration, /'email_complained',true/i);
  assert.match(migration, /WHEN 'email.delivered' THEN 'delivered'/i);
  assert.match(migration, /WHEN 'email.bounced' THEN 'failed'/i);
  assert.match(migration, /email_delivery_event_at/i);
  assert.match(migration, /v_incoming_rank >= v_current_rank/i);
  assert.match(migration, /WHEN 'email.delivered' THEN 3/i);
});

test("Resend webhook verifies Svix signatures and records outbound events before inbound handling", () => {
  assert.match(route, /verifySvix\(raw,request,secret\)/);
  assert.match(route, /request\.headers\.get\("svix-id"\)/);
  assert.ok(route.includes("apply_resend_email_event($1,$2,$3,$4::timestamptz,$5)"));
  assert.ok(route.indexOf("outboundEmailEvents.has(event?.type)") < route.indexOf('event?.type!=="email.received"'));
  assert.match(route, /correlationTag/);
  assert.ok(route.includes('data.tags'));
  assert.ok(route.includes('ingestEmailMessage('));
});
