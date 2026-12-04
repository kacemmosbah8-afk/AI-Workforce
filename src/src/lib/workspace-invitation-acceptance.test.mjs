import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
const migration = readFileSync(new URL("../migrations/20270103_workspace_invitation_acceptance.sql", import.meta.url), "utf8");
test("invitation acceptance binds the hashed token to the verified identity and one transaction", () => {
  assert.match(migration, /accepted_by uuid REFERENCES public\.profiles\(id\)/);
  assert.match(migration, /p_token_hash !~ '\^\[a-f0-9\]\{64\}\$'/);
  assert.match(migration, /lower\(v_invitation\.email\)<>lower\(trim\(p_email\)\)/);
  assert.match(migration, /FOR UPDATE/);
  assert.match(migration, /accepted_at=now\(\),accepted_by=p_user_id/);
  assert.match(migration, /ON CONFLICT\(workspace_id,user_id\) DO UPDATE/);
  assert.match(migration, /v_existing_status='suspended'/);
  assert.match(migration, /SECURITY DEFINER/);
  assert.match(migration, /REVOKE ALL ON FUNCTION public\.accept_workspace_invitation/);
  assert.match(migration, /GRANT EXECUTE ON FUNCTION public\.accept_workspace_invitation.*TO aiw_app/);
});
test("invitation acceptance is idempotent only for the same accepting identity", () => {
  assert.match(migration, /v_invitation\.accepted_by IS DISTINCT FROM p_user_id/);
  assert.match(migration, /RETURN QUERY SELECT v_workspace\.id,v_workspace\.name,v_workspace\.slug/);
});
