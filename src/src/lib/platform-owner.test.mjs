import assert from "node:assert/strict";
import { test } from "node:test";
import { isPlatformOwner } from "./platform-owner.ts";

test("platform owner access is denied when no identity or allowlist is configured", () => {
  assert.equal(isPlatformOwner(null, {}), false);
  assert.equal(isPlatformOwner({ id: "user-1", email: "owner@example.com" }, {}), false);
});

test("platform owner is matched by exact user ID in a comma-separated allowlist", () => {
  const env = { AIW_PLATFORM_OWNER_USER_IDS: " user-1, user-2 " };
  assert.equal(isPlatformOwner({ id: "user-2", email: "someone@example.com" }, env), true);
  assert.equal(isPlatformOwner({ id: "user-3" }, env), false);
});

test("verified owner email matching is case-insensitive and exact", () => {
  const env = { AIW_PLATFORM_OWNER_EMAILS: "Owner@example.com, admin@example.com " };
  assert.equal(isPlatformOwner({ id: "user-1", email: "OWNER@EXAMPLE.COM", emailVerified: true }, env), true);
  assert.equal(isPlatformOwner({ id: "user-2", email: "OWNER@EXAMPLE.COM", emailVerified: false }, env), false);
  assert.equal(isPlatformOwner({ id: "user-3", email: "OWNER@EXAMPLE.COM" }, env), false);
  assert.equal(isPlatformOwner({ id: "user-1", email: "not-owner@example.com" }, env), false);
});

test("user IDs take precedence without granting access to similarly named identities", () => {
  const env = { AIW_PLATFORM_OWNER_USER_IDS: "owner-123" };
  assert.equal(isPlatformOwner({ id: "owner-123" }, env), true);
  assert.equal(isPlatformOwner({ id: "owner-1234" }, env), false);
});
