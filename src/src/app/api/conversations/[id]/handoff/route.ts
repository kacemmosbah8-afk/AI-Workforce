import { tenant } from "@/lib/tenant";

export const runtime = "nodejs";
type Context = { params: Promise<{ id: string }> };
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const headers = { "Cache-Control": "private, no-store" };

export async function POST(request: Request, { params }: Context) {
  const { id } = await params;
  if (!uuid.test(id)) return Response.json({ error: "Invalid conversation ID." }, { status: 400, headers });
  if (request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json") {
    return Response.json({ error: "Content-Type must be application/json." }, { status: 415, headers });
  }
  const origin = request.headers.get("origin");
  if (origin) {
    try {
      if (new URL(origin).origin !== new URL(request.url).origin) return Response.json({ error: "Cross-origin requests are not allowed." }, { status: 403, headers });
    } catch {
      return Response.json({ error: "Invalid request origin." }, { status: 403, headers });
    }
  } else if (request.headers.get("sec-fetch-site") === "cross-site") {
    return Response.json({ error: "Cross-origin requests are not allowed." }, { status: 403, headers });
  }
  let body: any = {};
  try {
    const raw = await request.text();
    if (new TextEncoder().encode(raw).byteLength > 4000) return Response.json({ error: "Request is too large." }, { status: 413, headers });
    body = raw ? JSON.parse(raw) : {};
  } catch {
    return Response.json({ error: "Invalid JSON body." }, { status: 400, headers });
  }
  const reason = typeof body.reason === "string" ? body.reason.trim().slice(0, 500) : "Requested by workspace team";

  const result = await tenant(async (client, workspaceId) => {
    const actor = await client.query("select current_setting('app.user_id',true)::uuid as user_id");
    const actorId = actor.rows[0]?.user_id;
    if (!actorId) return { kind: "unauthorized" as const };
    const conversation = await client.query(
      "select id,status from public.conversations where workspace_id=$1 and id=$2 for update",
      [workspaceId, id],
    );
    if (!conversation.rows[0]) return { kind: "missing" as const };

    const existing = await client.query(
      `select id,reason,status,created_at from public.handoffs
        where workspace_id=$1 and conversation_id=$2 and status in ('open','accepted')
        order by created_at desc limit 1`,
      [workspaceId, id],
    );
    if (existing.rows[0]) {
      await client.query("update public.handoffs set assigned_user_id=$3 where workspace_id=$1 and id=$2", [workspaceId, existing.rows[0].id, actorId]);
      await client.query("update public.conversations set status='handed_off',assigned_user_id=$3,updated_at=now() where workspace_id=$1 and id=$2", [workspaceId, id, actorId]);
      return { kind: "existing" as const, handoff: { ...existing.rows[0], assigned_user_id: actorId } };
    }

    await client.query(
      "update public.conversations set status='handed_off',assigned_user_id=$3,updated_at=now() where workspace_id=$1 and id=$2",
      [workspaceId, id, actorId],
    );
    const handoff = await client.query(
      `insert into public.handoffs(workspace_id,conversation_id,reason,status,assigned_user_id)
       values($1,$2,$3,'open',$4)
       returning id,conversation_id,reason,status,assigned_user_id,created_at`,
      [workspaceId, id, reason || "Requested by workspace team", actorId],
    );
    return { kind: "created" as const, handoff: handoff.rows[0] };
  });

  if (result === null) return Response.json({ error: "Unauthorized" }, { status: 401, headers });
  if (result.kind === "unauthorized") return Response.json({ error: "Your workspace session could not be verified." }, { status: 401, headers });
  if (result.kind === "missing") return Response.json({ error: "Conversation not found." }, { status: 404, headers });
  return Response.json({ handoff: result.handoff, already_open: result.kind === "existing" }, {
    status: result.kind === "created" ? 201 : 200,
    headers,
  });
}
