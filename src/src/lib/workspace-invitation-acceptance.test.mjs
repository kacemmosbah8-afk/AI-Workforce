import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
const migration = readFileSync(new URL("../../migrations/20270103_workspace_invitation_acceptance.sql", import.meta.url), "utf8");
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

test("invitation API requires a verified authenticated email and hashes the bearer token", () => {
  const api = readFileSync(new URL("../app/api/workspace/invitations/accept/route.ts", import.meta.url), "utf8");
  assert.match(api, /user\.emailVerified !== true/);
  assert.match(api, /createHash\("sha256"\)/);
  assert.match(api, /sameOrigin\(request\)/);
  assert.match(api, /public\.accept_workspace_invitation/);
});
test("authentication UI supports OTP verification and a safe post-auth return path", () => {
  const authPage = readFileSync(new URL("../app/auth/[mode]/page.tsx", import.meta.url), "utf8");
  assert.match(authPage, /email-otp\/verify-email/);
  assert.match(authPage, /startsWith\("\/\/"/);
  assert.match(authPage, /safeNextPath/);
});

test("invitation delivery uses the verified sender when configured and keeps a manual-link fallback", () => {
  const route = readFileSync(new URL("../app/api/workspace/invitations/route.ts", import.meta.url), "utf8");
  const teamPage = readFileSync(new URL("../app/workforce/team/page.tsx", import.meta.url), "utf8");
  assert.match(route, /RESEND_API_KEY/);
  assert.match(route, /RESEND_FROM_EMAIL/);
  assert.match(route, /Idempotency-Key/);
  assert.match(route, /manual_link_required/);
  assert.match(route, /invitation_url/);
  assert.match(teamPage, /data\.email_delivery === "sent"/);
  assert.match(teamPage, /issued\.url/);
});
