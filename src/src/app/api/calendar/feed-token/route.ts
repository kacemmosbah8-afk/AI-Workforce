import { createHash, randomBytes } from "node:crypto";
import { tenant } from "@/lib/tenant";

export const runtime = "nodejs";
const headers = { "Cache-Control": "private, no-store" };

function sameOrigin(request: Request) {
  const origin = request.headers.get("origin");
  if (origin) {
    try { return new URL(origin).origin === new URL(request.url).origin; }
    catch { return false; }
  }
  return request.headers.get("sec-fetch-site") !== "cross-site";
}

async function authorizeOwner() {
  return tenant(async (client, workspaceId) => {
    const member = await client.query(
      "select role from public.workspace_members where workspace_id=$1 and user_id::text=current_setting('app.user_id',true) and status='active' limit 1",
      [workspaceId],
    );
    return { workspaceId, allowed: ["owner", "admin"].includes(member.rows[0]?.role) };
  });
}

export async function GET() {
  const result = await tenant(async (client, workspaceId) => {
    const member = await client.query(
      "select role from public.workspace_members where workspace_id=$1 and user_id::text=current_setting('app.user_id',true) and status='active' limit 1",
      [workspaceId],
    );
    if (!["owner", "admin"].includes(member.rows[0]?.role)) return { forbidden: true as const };
    const token = await client.query(
      "select id,created_at from public.calendar_feed_tokens where workspace_id=$1 and revoked_at is null order by created_at desc limit 1",
      [workspaceId],
    );
    return { configured: token.rows.length > 0, created_at: token.rows[0]?.created_at || null };
  });
  if (result === null) return Response.json({ error: "Unauthorized" }, { status: 401, headers });
  if ("forbidden" in result) return Response.json({ error: "Only workspace owners and admins can manage calendar subscriptions." }, { status: 403, headers });
  return Response.json(result, { headers });
}

export async function POST(request: Request) {
  if (!sameOrigin(request)) return Response.json({ error: "Cross-origin requests are not allowed." }, { status: 403, headers });
  const configuredBase = process.env.NEXT_PUBLIC_APP_URL || process.env.APP_BASE_URL;
  let baseUrl: string;
  try { baseUrl = configuredBase ? new URL(configuredBase).origin : new URL(request.url).origin; }
  catch { return Response.json({ error: "The platform base URL is not configured correctly." }, { status: 503, headers }); }

  const auth = await authorizeOwner();
  if (auth === null) return Response.json({ error: "Unauthorized" }, { status: 401, headers });
  if (!auth.allowed) return Response.json({ error: "Only workspace owners and admins can manage calendar subscriptions." }, { status: 403, headers });

  const token = randomBytes(32).toString("base64url");
  const tokenHash = createHash("sha256").update(token).digest("hex");
  const result = await tenant(async (client, workspaceId) => {
    if (workspaceId !== auth.workspaceId) return { changed: true as const };
    const member = await client.query(
      "select role from public.workspace_members where workspace_id=$1 and user_id::text=current_setting('app.user_id',true) and status='active' limit 1",
      [workspaceId],
    );
    if (!["owner", "admin"].includes(member.rows[0]?.role)) return { forbidden: true as const };
    await client.query(
      "update public.calendar_feed_tokens set revoked_at=now() where workspace_id=$1 and revoked_at is null",
      [workspaceId],
    );
    await client.query(
      "insert into public.calendar_feed_tokens(workspace_id,created_by,token_hash) values($1,current_setting('app.user_id',true)::uuid,$2)",
      [workspaceId, tokenHash],
    );
    return { created: true as const };
  });
  if (result === null) return Response.json({ error: "Unauthorized" }, { status: 401, headers });
  if ("changed" in result) return Response.json({ error: "Workspace changed. Please retry." }, { status: 409, headers });
  if ("forbidden" in result) return Response.json({ error: "Only workspace owners and admins can manage calendar subscriptions." }, { status: 403, headers });

  const feedUrl = new URL("/api/calendar/feed/" + token, baseUrl).toString();
  return Response.json({ feed_url: feedUrl, created_at: new Date().toISOString(), warning: "This URL grants read-only access to appointment details. Keep it private. Generating a new URL revokes the previous one." }, { status: 201, headers });
}

export async function DELETE(request: Request) {
  if (!sameOrigin(request)) return Response.json({ error: "Cross-origin requests are not allowed." }, { status: 403, headers });
  const result = await tenant(async (client, workspaceId) => {
    const member = await client.query(
      "select role from public.workspace_members where workspace_id=$1 and user_id::text=current_setting('app.user_id',true) and status='active' limit 1",
      [workspaceId],
    );
    if (!["owner", "admin"].includes(member.rows[0]?.role)) return { forbidden: true as const };
    const revoked = await client.query(
      "update public.calendar_feed_tokens set revoked_at=now() where workspace_id=$1 and revoked_at is null returning id",
      [workspaceId],
    );
    return { revoked_count: revoked.rows.length };
  });
  if (result === null) return Response.json({ error: "Unauthorized" }, { status: 401, headers });
  if ("forbidden" in result) return Response.json({ error: "Only workspace owners and admins can manage calendar subscriptions." }, { status: 403, headers });
  return Response.json(result, { headers });
}
