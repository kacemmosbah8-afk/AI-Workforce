import { createHash, randomBytes } from "node:crypto";

type InstagramOAuthEnvironment = Record<string, string | undefined>;

export function instagramOAuthReadiness(env: InstagramOAuthEnvironment = process.env) {
  const appId = env.INSTAGRAM_APP_ID?.trim() || "";
  const appSecret = env.INSTAGRAM_APP_SECRET?.trim() || "";
  const redirectUri = env.INSTAGRAM_REDIRECT_URI?.trim() || "";
  let validRedirect = false;
  try {
    const parsed = new URL(redirectUri);
    validRedirect = parsed.protocol === "https:" ||
      (parsed.protocol === "http:" && ["localhost", "127.0.0.1"].includes(parsed.hostname));
  } catch {
    validRedirect = false;
  }
  const missing = [
    ...(!appId ? ["INSTAGRAM_APP_ID"] : []),
    ...(!appSecret ? ["INSTAGRAM_APP_SECRET"] : []),
    ...(!validRedirect ? ["INSTAGRAM_REDIRECT_URI"] : []),
    ...(!env.APP_ENCRYPTION_KEY || !/^[a-f0-9]{64}$/i.test(env.APP_ENCRYPTION_KEY) ? ["APP_ENCRYPTION_KEY"] : []),
  ];
  return { configured: missing.length === 0, missing, redirectUri };
}

export function createInstagramOAuthState() {
  const state = randomBytes(32).toString("base64url");
  return { state, stateHash: hashInstagramOAuthState(state) };
}

export function hashInstagramOAuthState(state: string) {
  return createHash("sha256").update(state, "utf8").digest("hex");
}

export function buildInstagramAuthorizationUrl(
  state: string,
  env: InstagramOAuthEnvironment = process.env,
) {
  const readiness = instagramOAuthReadiness(env);
  if (!readiness.configured) throw new Error("Instagram Business Login is not configured.");
  const url = new URL("https://www.instagram.com/oauth/authorize");
  url.searchParams.set("client_id", env.INSTAGRAM_APP_ID!.trim());
  url.searchParams.set("redirect_uri", readiness.redirectUri);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("scope", "instagram_business_basic,instagram_business_manage_messages");
  url.searchParams.set("state", state);
  return url.toString();
}

type TokenExchangeResponse = {
  userId: string;
  username: string;
  accessToken: string;
  expiresIn: number;
};

async function providerJson(response: Response) {
  if (!response.ok) throw new Error("Instagram authorization failed.");
  const body = await response.json() as Record<string, unknown>;
  if (body.error || body.error_type) throw new Error("Instagram authorization failed.");
  return body;
}

export async function exchangeInstagramAuthorizationCode(
  code: string,
  env: InstagramOAuthEnvironment = process.env,
  fetcher: typeof fetch = fetch,
): Promise<TokenExchangeResponse> {
  const readiness = instagramOAuthReadiness(env);
  if (!readiness.configured || !code || code.length > 4096) {
    throw new Error("Instagram authorization is not configured or the authorization code is invalid.");
  }

  const form = new URLSearchParams({
    client_id: env.INSTAGRAM_APP_ID!.trim(),
    client_secret: env.INSTAGRAM_APP_SECRET!.trim(),
    grant_type: "authorization_code",
    redirect_uri: readiness.redirectUri,
    code,
  });
  const shortLivedResponse = await fetcher("https://api.instagram.com/oauth/access_token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: form,
    signal: AbortSignal.timeout(10_000),
    cache: "no-store",
  });
  const shortLived = await providerJson(shortLivedResponse);
  const shortToken = typeof shortLived.access_token === "string" ? shortLived.access_token : "";
  const shortUserId = String(shortLived.user_id || "");
  if (!shortToken || !/^\d{5,32}$/.test(shortUserId)) {
    throw new Error("Instagram did not return a valid professional account.");
  }

  const longUrl = new URL("https://graph.instagram.com/access_token");
  longUrl.searchParams.set("grant_type", "ig_exchange_token");
  longUrl.searchParams.set("client_secret", env.INSTAGRAM_APP_SECRET!.trim());
  longUrl.searchParams.set("access_token", shortToken);
  const longLivedResponse = await fetcher(longUrl, {
    method: "GET",
    signal: AbortSignal.timeout(10_000),
    cache: "no-store",
  });
  const longLived = await providerJson(longLivedResponse);
  const accessToken = typeof longLived.access_token === "string" ? longLived.access_token : "";
  const expiresIn = Number(longLived.expires_in || 0);
  if (!accessToken || !Number.isFinite(expiresIn) || expiresIn < 3600) {
    throw new Error("Instagram did not return a renewable long-lived token.");
  }

  const profileUrl = new URL("https://graph.instagram.com/me");
  profileUrl.searchParams.set("fields", "user_id,username");
  profileUrl.searchParams.set("access_token", accessToken);
  const profileResponse = await fetcher(profileUrl, {
    method: "GET",
    signal: AbortSignal.timeout(10_000),
    cache: "no-store",
  });
  const profile = await providerJson(profileResponse);
  const userId = String(profile.user_id || profile.id || "");
  const username = typeof profile.username === "string" ? profile.username.slice(0, 120) : "";
  if (!/^\d{5,32}$/.test(userId) || userId !== shortUserId || !username) {
    throw new Error("Instagram account identity could not be verified.");
  }
  return { userId, username, accessToken, expiresIn };
}
