import assert from "node:assert/strict";
import { test } from "node:test";
import {
  buildInstagramAuthorizationUrl,
  createInstagramOAuthState,
  exchangeInstagramAuthorizationCode,
  hashInstagramOAuthState,
  instagramOAuthReadiness,
} from "./instagram-oauth.ts";

const env = {
  INSTAGRAM_APP_ID: "123456789012345",
  INSTAGRAM_APP_SECRET: "instagram-app-secret-test",
  INSTAGRAM_REDIRECT_URI: "https://preview.example.com/api/integrations/instagram/callback",
  APP_ENCRYPTION_KEY: "ab".repeat(32),
};

test("Instagram Business Login readiness requires dedicated server credentials and an exact HTTPS callback", () => {
  assert.equal(instagramOAuthReadiness(env).configured, true);
  assert.deepEqual(
    instagramOAuthReadiness({ ...env, INSTAGRAM_REDIRECT_URI: "javascript:alert(1)" }).missing,
    ["INSTAGRAM_REDIRECT_URI"],
  );
  assert.ok(instagramOAuthReadiness({ ...env, INSTAGRAM_APP_SECRET: "" }).missing.includes("INSTAGRAM_APP_SECRET"));
  assert.ok(instagramOAuthReadiness({ ...env, APP_ENCRYPTION_KEY: "short" }).missing.includes("APP_ENCRYPTION_KEY"));
});

test("OAuth state is cryptographically random and only its SHA-256 hash is persisted", () => {
  const first = createInstagramOAuthState();
  const second = createInstagramOAuthState();
  assert.notEqual(first.state, second.state);
  assert.match(first.state, /^[A-Za-z0-9_-]{40,64}$/);
  assert.match(first.stateHash, /^[a-f0-9]{64}$/);
  assert.equal(first.stateHash, hashInstagramOAuthState(first.state));
  assert.notEqual(first.stateHash, first.state);
});

test("authorization URL requests only the Instagram profile and messaging permissions", () => {
  const url = new URL(buildInstagramAuthorizationUrl("state-value", env));
  assert.equal(url.origin, "https://www.instagram.com");
  assert.equal(url.pathname, "/oauth/authorize");
  assert.equal(url.searchParams.get("client_id"), env.INSTAGRAM_APP_ID);
  assert.equal(url.searchParams.get("redirect_uri"), env.INSTAGRAM_REDIRECT_URI);
  assert.equal(url.searchParams.get("response_type"), "code");
  assert.equal(url.searchParams.get("scope"), "instagram_business_basic,instagram_business_manage_messages");
  assert.equal(url.searchParams.get("state"), "state-value");
});

test("authorization code is exchanged, extended, and profile-verified before a token is returned", async () => {
  const calls = [];
  const fetcher = async (input, init = {}) => {
    const url = new URL(String(input));
    calls.push({ url, init });
    if (url.hostname === "api.instagram.com") {
      const form = new URLSearchParams(init.body);
      assert.equal(form.get("grant_type"), "authorization_code");
      assert.equal(form.get("code"), "one-time-code");
      return Response.json({ access_token: "short-lived-secret", user_id: "17841400000000000" });
    }
    if (url.pathname === "/access_token") {
      assert.equal(url.searchParams.get("grant_type"), "ig_exchange_token");
      assert.equal(url.searchParams.get("access_token"), "short-lived-secret");
      return Response.json({ access_token: "long-lived-secret", expires_in: 5184000 });
    }
    assert.equal(url.pathname, "/me");
    assert.equal(url.searchParams.get("access_token"), "long-lived-secret");
    return Response.json({ user_id: "17841400000000000", username: "sample_business" });
  };

  const result = await exchangeInstagramAuthorizationCode("one-time-code", env, fetcher);
  assert.equal(result.userId, "17841400000000000");
  assert.equal(result.username, "sample_business");
  assert.equal(result.accessToken, "long-lived-secret");
  assert.equal(result.expiresIn, 5184000);
  assert.equal(calls.length, 3);
});

test("OAuth refuses a profile identity that does not match the authorized token owner", async () => {
  let step = 0;
  const fetcher = async () => {
    step += 1;
    if (step === 1) return Response.json({ access_token: "short", user_id: "17841400000000000" });
    if (step === 2) return Response.json({ access_token: "long", expires_in: 5184000 });
    return Response.json({ user_id: "17841400000000001", username: "wrong_account" });
  };
  await assert.rejects(
    exchangeInstagramAuthorizationCode("one-time-code", env, fetcher),
    /identity could not be verified/,
  );
});

test("OAuth routes bind state to the signed-in tenant admin and keep the channel disabled after token storage", async () => {
  const { readFile } = await import("node:fs/promises");
  const connect = await readFile(new URL("../app/api/integrations/instagram/connect/route.ts", import.meta.url), "utf8");
  const callback = await readFile(new URL("../app/api/integrations/instagram/callback/route.ts", import.meta.url), "utf8");
  const migration = await readFile(new URL("../../migrations/20270113_instagram_oauth.sql", import.meta.url), "utf8");

  assert.match(connect, /role IN|\["owner","admin"\]/);
  assert.match(connect, /state_hash/);
  assert.match(callback, /consumed_at is null and expires_at>now\(\)/);
  assert.match(callback, /hashInstagramOAuthState\(state\)/);
  assert.match(callback, /seal\(result\.accessToken\)/);
  assert.match(callback, /channel_credentials/);
  assert.match(callback, /set is_enabled=false/);
  assert.match(callback, /status='pending'/);
  assert.match(migration, /ENABLE ROW LEVEL SECURITY/);
  assert.match(migration, /FORCE ROW LEVEL SECURITY/);
  assert.match(migration, /interval '10 minutes'/);
});

test("Meta webhook uses the Instagram app secret and accepts an optional Instagram verify token", async () => {
  const { readFile } = await import("node:fs/promises");
  const webhook = await readFile(new URL("../app/api/webhooks/whatsapp/route.ts", import.meta.url), "utf8");
  assert.match(webhook, /body\?\.object === "instagram"/);
  assert.match(webhook, /INSTAGRAM_APP_SECRET \|\| process\.env\.META_APP_SECRET/);
  assert.match(webhook, /INSTAGRAM_VERIFY_TOKEN/);
});
