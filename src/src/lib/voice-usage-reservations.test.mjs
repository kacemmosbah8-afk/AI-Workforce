import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";

const migration = await readFile(new URL("../../migrations/20270102_voice_usage_reservations.sql", import.meta.url), "utf8");
const callsRoute = await readFile(new URL("../app/api/voice/calls/route.ts", import.meta.url), "utf8");
const webhookRoute = await readFile(new URL("../app/api/webhooks/retell/route.ts", import.meta.url), "utf8");

test("voice usage reservation serializes quota checks and counts active reservations", () => {
  assert.match(migration, /pg_advisory_xact_lock/);
  assert.match(migration, /voice_minutes_per_month/);
  assert.match(migration, /sum\\((?:r\\.)?reserved_minutes\\)/);
  assert.match(migration, /status='active'/);
  assert.match(migration, /UNIQUE\(workspace_id,idempotency_key\)/);
});

test("voice reservation functions are not directly writable by the app role", () => {
  assert.match(migration, /REVOKE INSERT,UPDATE,DELETE,TRUNCATE ON public\.voice_usage_reservations FROM aiw_app/);
  assert.match(migration, /REVOKE ALL ON FUNCTION public\.reserve_voice_call_minutes/);
  assert.match(migration, /GRANT EXECUTE ON FUNCTION public\.reserve_voice_call_minutes/);
});

test("outbound calls reserve fifteen minutes before contacting Retell", () => {
  const reserve = callsRoute.indexOf("reserve_voice_call_minutes");
  const providerCall = callsRoute.indexOf("retell.call.createPhoneCall");
  const attach = callsRoute.indexOf("attach_voice_call_reservation");
  assert.notEqual(reserve, -1);
  assert.notEqual(providerCall, -1);
  assert.notEqual(attach, -1);
  assert.ok(reserve < providerCall, "quota reservation must precede the provider side effect");
  assert.ok(providerCall < attach, "provider call ID must be attached after provider creation");
});

test("analyzed Retell webhook reconciles reservation after actual usage is recorded", () => {
  const ingest = webhookRoute.indexOf("ingest_retell_call_event");
  const reconcile = webhookRoute.indexOf("reconcile_voice_call_reservation");
  assert.notEqual(ingest, -1);
  assert.notEqual(reconcile, -1);
  assert.ok(ingest < reconcile);
  assert.match(webhookRoute, /payload\.event === "call_analyzed"/);
});
