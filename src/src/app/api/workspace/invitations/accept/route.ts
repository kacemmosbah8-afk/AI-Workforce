import { createHash } from "node:crypto";
import { auth } from "@/lib/auth/server";
import { pool } from "@/lib/db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "private, no-store" };
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function sameOrigin(request: Request) {
  const origin = request.headers.get("origin");
  if (origin) {
    try { return new URL(origin).origin === new URL(request.url).origin; }
    catch { return false; }
  }
  return request.headers.get("sec-fetch-site") !== "cross-site";
}

export async function POST(request: Request) {
  if (!sameOrigin(request)) return Response.json({ error: "Cross-origin requests are not allowed." }, { status: 403, headers });
  if (request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json") {
    return Response.json({ error: "Content-Type must be application/json." }, { status: 415, headers });
  }

  const session = await auth.getSession();
  const user = session.data?.user as (NonNullable<typeof session.data>["user"] & { emailVerified?: boolean; name?: string | null }) | undefined;
  if (!user?.id || !user.email || !uuid.test(user.id)) {
    return Response.json({ error: "Sign in before accepting this invitation." }, { status: 401, headers });
  }
  if (user.emailVerified !== true) {
    return Response.json({ error: "Verify this email address before accepting the invitation." }, { status: 403, headers });
  }

  let body: any;
  try {
    const raw = await request.text();
    if (new TextEncoder().encode(raw).byteLength > 2000) return Response.json({ error: "Request is too large." }, { status: 413, headers });
    body = JSON.parse(raw);
  } catch {
    return Response.json({ error: "Invalid JSON body." }, { status: 400, headers });
  }
  const token = typeof body?.token === "string" ? body.token.trim().toLowerCase() : "";
  if (!/^[a-f0-9]{64}$/.test(token)) return Response.json({ error: "This invitation link is invalid or incomplete." }, { status: 400, headers });

  try {
    const tokenHash = createHash("sha256").update(token).digest("hex");
    const accepted = await pool.query(
      "select * from public.accept_workspace_invitation($1,$2,$3,$4)",
      [tokenHash, user.id, user.email, user.name || null],
    );
    const workspace = accepted.rows[0];
    if (!workspace?.workspace_id) return Response.json({ error: "This invitation could not be accepted." }, { status: 400, headers });
    return Response.json({ accepted: true, workspace }, { headers });
  } catch {
    return Response.json({ error: "This invitation is expired, revoked, already used by another account, or does not match your verified email." }, { status: 400, headers });
  }
}
