import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const migration = readFileSync(new URL("../../migrations/20270107_paddle_adjustments.sql", import.meta.url), "utf8");
const route = readFileSync(new URL("../app/api/webhooks/paddle/route.ts", import.meta.url), "utf8");

test("Paddle adjustments are stored separately from immutable transaction records", () => {
  assert.match(migration, /CREATE TABLE IF NOT EXISTS public\.billing_adjustments/);
  assert.match(migration, /provider_adjustment_id text NOT NULL/);
  assert.match(migration, /UNIQUE\(provider,provider_adjustment_id\)/);
  assert.match(migration, /FORCE ROW LEVEL SECURITY/);
  assert.match(migration, /billing_adjustments_workspace_access/);
});

test("adjustment workspace resolution is restricted to the known Paddle transaction or subscription", () => {
  assert.match(migration, /resolve_paddle_adjustment_workspace/);
  assert.match(migration, /SECURITY DEFINER/);
  assert.match(migration, /REVOKE ALL ON FUNCTION public\.resolve_paddle_adjustment_workspace/);
  assert.match(migration, /GRANT EXECUTE ON FUNCTION public\.resolve_paddle_adjustment_workspace/);
});

test("adjustment webhook stores action, approval state, totals and bounded item details", () => {
  assert.match(route, /isPaddleAdjustmentAction\(action\)/);
  assert.match(route, /mapPaddleAdjustmentStatus\(data\.status\)/);
  assert.match(route, /items\.slice\(0, 50\)/);
  assert.match(route, /provider_event_occurred_at<=excluded\.provider_event_occurred_at/);
});
