import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
const migration = await readFile(new URL("../../migrations/20270104_workflow_event_queue_rls.sql", import.meta.url), "utf8");
test("workflow event queue app access is scoped to active workspace membership", () => {
  assert.match(migration, /ALTER TABLE public\.workflow_event_queue ENABLE ROW LEVEL SECURITY/);
  assert.match(migration, /CREATE POLICY workflow_event_queue_workspace_access/);
  assert.match(migration, /FOR ALL TO aiw_app/);
  assert.match(migration, /current_setting\('app\.workspace_id', true\)/);
  assert.match(migration, /current_setting\('app\.user_id', true\)/);
  assert.match(migration, /m\.status = 'active'/);
  assert.match(migration, /WITH CHECK/);
  assert.doesNotMatch(migration, /FORCE ROW LEVEL SECURITY/);
});
