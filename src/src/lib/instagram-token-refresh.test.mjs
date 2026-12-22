import assert from "node:assert/strict";
import { test } from "node:test";
import { refreshInstagramLongLivedToken } from "./instagram-token-refresh.ts";

test("validates numeric Instagram professional account identifiers", async () => {
  await assert.rejects(
    refreshInstagramLongLivedToken("token", "pending:00000000-0000-0000-0000-000000000000", async () => {
      throw new Error("fetch must not be called for an invalid account id");
    }),
    /input is invalid/,
  );
});

test("refreshes a long-lived token and verifies the same Instagram account", async () => {
  const calls = [];
  const fetcher = async (input) => {
    const url = new URL(String(input));
    calls.push(url);
    if (url.pathname === "/refresh_access_token") {
      assert.equal(url.searchParams.get("grant_type"), "ig_refresh_token");
      assert.equal(url.searchParams.get("access_token"), "old-token");
      return Response.json({ access_token: "new-token", expires_in: 5184000 });
    }
    assert.equal(url.pathname, "/me");
    assert.equal(url.searchParams.get("access_token"), "new-token");
    return Response.json({ user_id: "17841400000000000", username: "sample_business" });
  };

  const result = await refreshInstagramLongLivedToken("old-token", "17841400000000000", fetcher);
  assert.equal(result.accessToken, "new-token");
  assert.equal(result.expiresIn, 5184000);
  assert.equal(result.username, "sample_business");
  assert.equal(calls.length, 2);
});

test("rejects a refresh that returns another account identity", async () => {
  let call = 0;
  const fetcher = async () => {
    call += 1;
    if (call === 1) return Response.json({ access_token: "new-token", expires_in: 5184000 });
    return Response.json({ user_id: "17841400000000001", username: "different_account" });
  };
  await assert.rejects(
    refreshInstagramLongLivedToken("old-token", "17841400000000000", fetcher),
    /identity could not be verified/,
  );
});

test("rejects expired/revoked provider responses without exposing provider payloads", async () => {
  const fetcher = async () => Response.json(
    { error: { message: "secret provider diagnostic" } },
    { status: 400 },
  );
  await assert.rejects(
    refreshInstagramLongLivedToken("old-token", "17841400000000000", fetcher),
    (error) => {
      assert.match(error.message, /refresh failed/);
      assert.doesNotMatch(error.message, /secret provider diagnostic/);
      return true;
    },
  );
});

test("refresh cron requires CRON_SECRET and uses a leased platform-only database path", async () => {
  const { readFile } = await import("node:fs/promises");
  const route = await readFile(new URL("../app/api/cron/instagram-token-refresh/route.ts", import.meta.url), "utf8");
  const migration = await readFile(new URL("../../migrations/20270114_instagram_token_refresh.sql", import.meta.url), "utf8");
  const schedule = await readFile(new URL("../../vercel.json", import.meta.url), "utf8");

  assert.match(route, /authorization.*Bearer/);
  assert.match(route, /getPlatformDatabasePool/);
  assert.match(route, /SKIP LOCKED/);
  assert.match(route, /refresh_lease_id/);
  assert.match(route, /unseal\(/);
  assert.match(route, /seal\(/);
  assert.match(route, /is_enabled=false/);
  assert.match(
    route,
    /UPDATE public\.agent_channels ac SET is_enabled=false[\s\S]*?JOIN public\.channel_accounts ca[\s\S]*?ca\.channel='instagram'[\s\S]*?cc\.expires_at <= now\(\)/,
    "expired-token disablement must be restricted to Instagram channel accounts",
  );
  assert.match(route, /expires_at > now\(\)/);
  assert.match(route, /expired_reconnect_required/);
  assert.match(route, /LIMIT 5/);
  assert.match(route, /Promise\.all\(candidates\.map/);
  assert.match(migration, /GRANT SELECT \(/);
  assert.match(migration, /encrypted_access_token/);
  assert.match(migration, /refresh_lease_expires_at/);
  assert.match(migration, /GRANT SELECT \(workspace_id, channel_account_id, encrypted_access_token/);
  assert.match(migration, /GRANT UPDATE \(is_enabled\) ON public\.agent_channels/);
  assert.doesNotMatch(migration, /GRANT SELECT, UPDATE ON public\.agent_channels/);
  const failedRefreshPath = route.slice(route.indexOf("refresh_error='refresh_failed'"));
  assert.match(
    failedRefreshPath,
    /UPDATE public\.agent_channels ac SET is_enabled=false[\s\S]*?ca\.channel='instagram'/,
    "failed-refresh disablement must be restricted to Instagram accounts",
  );
  assert.match(schedule, /instagram-token-refresh/);
});
