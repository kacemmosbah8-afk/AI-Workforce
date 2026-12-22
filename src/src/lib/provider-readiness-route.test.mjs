import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";

const route = await readFile(new URL("../app/api/admin/provider-status/route.ts", import.meta.url), "utf8");
const page = await readFile(new URL("../app/workforce/integrations/page.tsx", import.meta.url), "utf8");

test("provider diagnostics authenticate platform owner before database diagnostics", () => {
  const guard = route.indexOf("if (!isPlatformOwner(user))");
  const databaseQuery = route.indexOf("await pool.query");
  assert.notEqual(guard, -1);
  assert.notEqual(databaseQuery, -1);
  assert.ok(guard < databaseQuery, "owner authorization must precede diagnostic database queries");
});

test("owner diagnostics inspect schema metadata only and never return secret values", () => {
  assert.match(route, /to_regclass\('public\.agent_orchestration_jobs'\)/);
  assert.match(route, /to_regclass\('public\.whatsapp_outbox'\)/);
  assert.match(route, /to_regclass\('public\.provider_usage_events'\)/);
  assert.match(route, /current_user as database_role/);
  assert.match(route, /rolbypassrls/);
  assert.match(route, /row_security_active/);
  assert.match(route, /workflow_event_queue/);
  assert.match(route, /voice_event_ledger_access/);
  assert.match(route, /secrets_exposed:\s*false/);
  assert.match(route, /scope:\s*"schema_and_connectivity_only"/);
  assert.match(route, /key: "worker_cadence"[\s\S]*?status: "warning"/);
  assert.doesNotMatch(route, /process\.env\[[^\]]+\]\s*[,}]|secret_value\s*:/i);
});

test("owner integrations page labels diagnostics as checks, not production proof", () => {
  assert.match(page, /LIVE PLATFORM DIAGNOSTICS/);
  assert.match(page, /not production approval/i);
  assert.match(page, /providerStatus\?\.system/);
});
