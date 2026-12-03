import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";

test("provider usage ledger is append-only, idempotent and tenant-isolated", async () => {
  const sql = await readFile(new URL("../../migrations/20261231_provider_usage_cost_ledger.sql", import.meta.url), "utf8");
  assert.match(sql, /UNIQUE\(workspace_id,provider,idempotency_key\)/);
  assert.match(sql, /ENABLE ROW LEVEL SECURITY/);
  assert.match(sql, /FORCE ROW LEVEL SECURITY/);
  assert.match(sql, /current_setting\('app\.workspace_id',true\)/);
  assert.match(sql, /current_setting\('app\.user_id',true\)/);
  assert.match(sql, /REVOKE UPDATE,DELETE,TRUNCATE/);
  assert.match(sql, /provider_cost_amount IS NULL/);
  assert.match(sql, /cost_source IN \('unknown','provider_reported','estimated','manual_import'\)/);
});
