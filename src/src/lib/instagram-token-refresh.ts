type InstagramRefreshEnvironment = Record<string, string | undefined>;

async function readProviderJson(response: Response) {
  if (!response.ok) throw new Error("Instagram token refresh failed.");
  const body = await response.json() as Record<string, unknown>;
  if (body.error || body.error_type) throw new Error("Instagram token refresh failed.");
  return body;
}

export async function refreshInstagramLongLivedToken(
  accessToken: string,
  expectedUserId: string,
  fetcher: typeof fetch = fetch,
) {
  if (!accessToken || !/^\\d{5,32}$/.test(expectedUserId)) {
    throw new Error("Instagram refresh input is invalid.");
  }

  const refreshUrl = new URL("https://graph.instagram.com/refresh_access_token");
  refreshUrl.searchParams.set("grant_type", "ig_refresh_token");
  refreshUrl.searchParams.set("access_token", accessToken);
  const refreshed = await readProviderJson(await fetcher(refreshUrl, {
    method: "GET",
    signal: AbortSignal.timeout(10_000),
    cache: "no-store",
  }));

  const nextToken = typeof refreshed.access_token === "string" ? refreshed.access_token : "";
  const expiresIn = Number(refreshed.expires_in || 0);
  if (!nextToken || !Number.isFinite(expiresIn) || expiresIn < 3600) {
    throw new Error("Instagram did not return a valid refreshed token.");
  }

  const profileUrl = new URL("https://graph.instagram.com/me");
  profileUrl.searchParams.set("fields", "user_id,username");
  profileUrl.searchParams.set("access_token", nextToken);
  const profile = await readProviderJson(await fetcher(profileUrl, {
    method: "GET",
    signal: AbortSignal.timeout(10_000),
    cache: "no-store",
  }));
  const userId = String(profile.user_id || profile.id || "");
  const username = typeof profile.username === "string" ? profile.username.slice(0, 120) : "";
  if (userId !== expectedUserId || !username) {
    throw new Error("Instagram account identity could not be verified after refresh.");
  }
  return { accessToken: nextToken, expiresIn, userId, username };
}
