import { tenant } from "@/lib/tenant";

export const runtime = "nodejs";
const headers = { "Cache-Control": "private, no-store" };
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
type Context = { params: Promise<{ id: string }> };

export async function PATCH(request: Request, { params }: Context) {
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

  let body: unknown;
  try {
    const raw = await request.text();
    if (new TextEncoder().encode(raw).byteLength > 2000) return Response.json({ error: "Request is too large." }, { status: 413, headers });
    body = JSON.parse(raw);
  } catch {
    return Response.json({ error: "Invalid JSON body." }, { status: 400, headers });
  }
  if (!body || typeof body !== "object" || Array.isArray(body) ||
      Object.keys(body).length !== 1 || !("assigned_user_id" in body)) {
    return Response.json({ error: "Provide only assigned_user_id." }, { status: 400, headers });
  }
  const assigneeId = (body as Record<string, unknown>).assigned_user_id;
  if (assigneeId !== null && (typeof assigneeId !== "string" || !uuid.test(assigneeId))) {
    return Response.json({ error: "Invalid team member." }, { status: 400, headers });
  }

  const result = await tenant(async (client, workspaceId) => {
    const conversation = await client.query(
      "select id,status from public.conversations where workspace_id=$1 and id=$2 for update",
      [workspaceId, id],
    );
    if (!conversation.rows[0]) return { kind: "missing" as const };
    if (assigneeId) {
      const member = await client.query(
        "select 1 from public.workspace_members where workspace_id=$1 and user_id=$2 and status='active' limit 1",
        [workspaceId, assigneeId],
      );
      if (!member.rows[0]) return { kind: "invalid_assignee" as const };
    }
    const active = await client.query(
      "select id from public.handoffs where workspace_id=$1 and conversation_id=$2 and status in ('open','accepted') order by created_at desc limit 1 for update",
      [workspaceId, id],
    );
    if (!assigneeId) {
      if (active.rows[0]) {
        await client.query("update public.handoffs set status='cancelled',resolved_at=now() where workspace_id=$1 and id=$2", [workspaceId, active.rows[0].id]);
      }
      await client.query(
        "update public.conversations set assigned_user_id=null,status=case when status='handed_off' then 'open' else status end,updated_at=now() where workspace_id=$1 and id=$2",
        [workspaceId, id],
      );
      return { kind: "updated" as const, assigned_user_id: null };
    }
    if (active.rows[0]) {
      await client.query("update public.handoffs set assigned_user_id=$3 where workspace_id=$1 and id=$2", [workspaceId, active.rows[0].id, assigneeId]);
    } else {
      await client.query(
        "insert into public.handoffs(workspace_id,conversation_id,reason,status,assigned_user_id) values($1,$2,'Assigned from team inbox','open',$3)",
        [workspaceId, id, assigneeId],
      );
    }
    await client.query(
      "update public.conversations set assigned_user_id=$3,status='handed_off',updated_at=now() where workspace_id=$1 and id=$2",
      [workspaceId, id, assigneeId],
    );
    return { kind: "updated" as const, assigned_user_id: assigneeId };
  });

  if (result === null) return Response.json({ error: "Unauthorized" }, { status: 401, headers });
  if (result.kind === "missing") return Response.json({ error: "Conversation not found." }, { status: 404, headers });
  if (result.kind === "invalid_assignee") return Response.json({ error: "The selected person is not an active member of this workspace." }, { status: 422, headers });
  return Response.json({ assigned_user_id: result.assigned_user_id }, { headers });
}
