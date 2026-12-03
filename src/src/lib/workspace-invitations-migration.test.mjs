import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";

const migration = await readFile(new URL("../../migrations/20261223_workspace_invitations.sql", import.meta.url), "utf8");
const route = await readFile(new URL("../app/api/workspace/invitations/route.ts", import.meta.url), "utf8");

test("workspace invitations store only token hashes and expire", () => {
  assert.match(migration, /token_hash text NOT NULL UNIQUE/);
  assert.match(migration, /expires_at timestamptz NOT NULL/);
  assert.match(migration, /accepted_at timestamptz/);
  assert.match(migration, /revoked_at timestamptz/);
  assert.match(migration, /workspace_id uuid NOT NULL REFERENCES public\.workspaces\(id\)/);
  assert.match(migration, /CHECK \(role = 'member'\)/);
});

test("workspace invitation access is tenant and admin scoped", () => {
  assert.match(migration, /ENABLE ROW LEVEL SECURITY/);
  assert.match(migration, /current_setting\('app\.workspace_id',true\)/);
  assert.match(migration, /current_setting\('app\.user_id',true\)/);
  assert.match(migration, /m\.role IN \('owner','admin'\)/);
  assert.match(migration, /REVOKE DELETE, TRUNCATE/);
});

test("invitation API hashes random tokens and limits operations to admins", () => {
  assert.match(route, /randomBytes\(32\)/);
  assert.match(route, /createHash\("sha256"\)/);
  assert.match(route, /Only workspace owners and admins/);
  assert.match(route, /now\(\)\+interval '7 days'/);
  assert.match(route, /set revoked_at=now\(\)/);
  assert.doesNotMatch(route, /PADDLE_API_KEY|META_APP_SECRET/);
});
