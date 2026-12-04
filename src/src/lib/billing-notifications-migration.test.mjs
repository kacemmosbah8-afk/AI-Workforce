import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const migration = readFileSync(new URL("../../../migrations/20270105_billing_lifecycle_notifications.sql", import.meta.url), "utf8");
const worker = readFileSync(new URL("../app/api/cron/billing-notifications/route.ts", import.meta.url), "utf8");
const dispatcher = readFileSync(new URL("../app/api/cron/dispatch/route.ts", import.meta.url), "utf8");
const billingApi = readFileSync(new URL("../app/api/billing/route.ts", import.meta.url), "utf8");

test("billing notices are deduplicated and tenant-readable only", () => {
  assert.match(migration, /UNIQUE\s*\(workspace_id,dedupe_key\)/i);
  assert.match(migration, /ENABLE ROW LEVEL SECURITY/i);
  assert.match(migration, /FORCE ROW LEVEL SECURITY/i);
  assert.match(migration, /workspace_id::text=current_setting\('app\.workspace_id',true\)/i);
  assert.match(migration, /m\.user_id::text=current_setting\('app\.user_id',true\)/i);
  assert.match(migration, /REVOKE INSERT,UPDATE,DELETE,TRUNCATE/i);
});

test("trial reminders and payment recovery notices are materialized idempotently", () => {
  assert.match(migration, /trial_3_days/);
  assert.match(migration, /trial_1_day/);
  assert.match(migration, /payment_past_due/);
  assert.match(migration, /ON CONFLICT\(workspace_id,dedupe_key\) DO NOTHING/i);
});

test("authenticated worker is wired into dispatcher and notices are returned by billing API", () => {
  assert.match(worker, /CRON_SECRET/);
  assert.match(worker, /materialize_billing_notifications/);
  assert.match(dispatcher, /billing-notifications/);
  assert.match(billingApi, /public\.billing_notifications/);
});
