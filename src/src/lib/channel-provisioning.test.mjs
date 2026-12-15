import assert from "node:assert/strict";
import { test } from "node:test";
import { emailProvisioningReadiness, parseProviderEmail, validateProvisionableAccount } from "./channel-provisioning.ts";

test("provider sender parsing accepts display-name format without exposing credentials", () => {
  assert.equal(parseProviderEmail("AI Workforce <support@example.com>"), "support@example.com");
  assert.equal(parseProviderEmail("invalid"), "");
});

test("email provisioning requires platform secrets and explicit provider-domain verification", () => {
  const env = {
    RESEND_API_KEY: "configured",
    RESEND_WEBHOOK_SECRET: "configured",
    RESEND_FROM_EMAIL: "AI Workforce <support@example.com>",
    RESEND_INBOUND_DOMAIN: "example.com",
    RESEND_SENDING_DOMAIN_VERIFIED: "true",
    RESEND_INBOUND_ENABLED: "true",
    RESEND_SMOKE_TEST_PASSED: "true",
  };
  assert.equal(emailProvisioningReadiness(env).configured, true);
  assert.deepEqual(emailProvisioningReadiness({ ...env, RESEND_INBOUND_ENABLED: "false" }).missing, ["RESEND_INBOUND_ENABLED"]);
  assert.deepEqual(emailProvisioningReadiness({ ...env, RESEND_SMOKE_TEST_PASSED: "false" }).missing, ["RESEND_SMOKE_TEST_PASSED"]);
  assert.equal(emailProvisioningReadiness({ ...env, RESEND_INBOUND_DOMAIN: "other.com" }).configured, false);
});

test("channel account identifiers are validated by channel", () => {
  assert.equal(validateProvisionableAccount("email", "sales@example.com"), true);
  assert.equal(validateProvisionableAccount("email", "not-an-email"), false);
  assert.equal(validateProvisionableAccount("instagram", "17841400000000000"), true);
  assert.equal(validateProvisionableAccount("instagram", "pending:550e8400-e29b-41d4-a716-446655440000"), true);
  assert.equal(validateProvisionableAccount("instagram", "account-id"), false);
});

test("provisioning endpoint is platform-owner-only, same-origin and rejects credential input", async () => {
  const { readFile } = await import("node:fs/promises");
  const route = await readFile(new URL("../app/api/admin/channel-provisioning/route.ts", import.meta.url), "utf8");
  assert.match(route, /isPlatformOwner\(user\)/);
  assert.match(route, /getPlatformDatabasePool\(\)/);
  assert.doesNotMatch(route, /from ["\x27]@\/lib\/db["\x27]/);
  assert.match(route, /isSameOriginRequest\(request\)/);
  assert.match(route, /const allowed = \["workspace_id", "agent_id", "channel", "external_account_id", "display_name"\]/);
  assert.match(route, /Provider credentials must never be submitted/);
  assert.match(route, /await assertChannelLimit/);
  assert.match(route, /await client\.query\("COMMIT"\)/);
});

test("Instagram is staged as pending until Meta authorization; it is never falsely connected", async () => {
  const { readFile } = await import("node:fs/promises");
  const route = await readFile(new URL("../app/api/admin/channel-provisioning/route.ts", import.meta.url), "utf8");
  assert.match(route, /let status: "connected" \| "pending" = "pending"/);
  assert.match(route, /awaiting_meta_authorization/);
  assert.match(route, /is_enabled=excluded\.is_enabled/);
});
