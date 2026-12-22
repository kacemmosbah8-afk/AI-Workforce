import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const migration = readFileSync(new URL("../../migrations/20270106_billing_notification_email_delivery.sql", import.meta.url), "utf8");
const worker = readFileSync(new URL("../app/api/cron/billing-notification-emails/route.ts", import.meta.url), "utf8");
const dispatcher = readFileSync(new URL("../app/api/cron/dispatch/route.ts", import.meta.url), "utf8");

test("billing email queue is durable, deduplicated by notice and retried with a bounded attempt count", () => {
  assert.match(migration, /email_status IN \('pending','processing','sent','failed'\)/);
  assert.match(migration, /FOR UPDATE OF n SKIP LOCKED/);
  assert.match(migration, /email_attempt_count>=5/);
  assert.match(migration, /email_processing_started_at < clock_timestamp\(\)-interval '10 minutes'/);
  assert.match(migration, /REVOKE ALL ON FUNCTION public\.claim_billing_notification_emails/);
});

test("email delivery uses the workspace owner's profile email and requires configured Resend sender", () => {
  assert.match(migration, /JOIN public\.profiles p ON p\.id=w\.owner_user_id/);
  assert.match(worker, /RESEND_API_KEY/);
  assert.match(worker, /RESEND_FROM_EMAIL/);
  assert.match(worker, /verified_email_sender_not_configured/);
  assert.match(worker, /Idempotency-Key/);
});

test("billing email worker is protected and included in the central dispatcher", () => {
  assert.match(worker, /CRON_SECRET/);
  assert.match(dispatcher, /billing-notification-emails/);
});
