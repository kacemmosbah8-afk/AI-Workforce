import { tenant } from "@/lib/tenant";

export const runtime = "nodejs";
const headers = { "Cache-Control": "private, no-store" };
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
type Context = { params: Promise<{ id: string }> };

export async function PATCH(request: Request, { params }: Context) {
  const { id } = await params;
  if (!uuid.test(id)) return Response.json({ error: "Invalid handoff ID." }, { status: 400, headers });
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
    if (new TextEncoder().encode(raw).byteLength > 4000) return Response.json({ error: "Request is too large." }, { status: 413, headers });
    body = JSON.parse(raw);
  } catch {
    return Response.json({ error: "Invalid JSON body." }, { status: 400, headers });
  }
  if (!body || typeof body !== "object" || Array.isArray(body) ||
      Object.keys(body).some((key) => !["status", "assigned_user_id"].includes(key))) {
    return Response.json({ error: "Only status and assigned_user_id may be updated." }, { status: 400, headers });
  }
  const input = body as Record<string, unknown>;
  const status = input.status;
  const assignedUserId = input.assigned_user_id === null || input.assigned_user_id === "" ? null : input.assigned_user_id;
  if (status !== undefined && !["open", "accepted", "resolved", "cancelled"].includes(String(status))) {
    return Response.json({ error: "Invalid handoff status." }, { status: 400, headers });
  }
  if (assignedUserId !== null && (typeof assignedUserId !== "string" || !uuid.test(assignedUserId))) {
    return Response.json({ error: "Invalid team member." }, { status: 400, headers });
  }
  if (status === undefined && !("assigned_user_id" in input)) {
    return Response.json({ error: "No handoff changes supplied." }, { status: 400, headers });
  }

  const result = await tenant(async (client, workspaceId) => {
    const member = await client.query(
      "select role from public.workspace_members where workspace_id=$1 and user_id::text=current_setting('app.user_id',true) and status='active' limit 1",
      [workspaceId],
    );
    if (!member.rows[0]) return { kind: "forbidden" as const };
    const handoff = await client.query(
      "select id,conversation_id,status from public.handoffs where workspace_id=$1 and id=$2 for update",
      [workspaceId, id],
    );
    if (!handoff.rows[0]) return { kind: "missing" as const };

    if (assignedUserId) {
      const assignee = await client.query(
        "select 1 from public.workspace_members where workspace_id=$1 and user_id=$2 and status='active' limit 1",
        [workspaceId, assignedUserId],
      );
      if (!assignee.rows[0]) return { kind: "invalid_assignee" as const };
    }

    const nextStatus = status === undefined ? handoff.rows[0].status : status;
    const nextAssignee = "assigned_user_id" in input ? assignedUserId : undefined;
    const updated = await client.query(
      `update public.handoffs
          set status=$3,
              assigned_user_id=case when $4::boolean then $5::uuid else assigned_user_id end,
              resolved_at=case when $3='resolved' then coalesce(resolved_at,now()) when $3 in ('open','accepted') then null else resolved_at end
        where workspace_id=$1 and id=$2
        returning id,conversation_id,reason,status,assigned_user_id,created_at,resolved_at`,
      [workspaceId, id, nextStatus, nextAssignee !== undefined, nextAssignee ?? null],
    );
    if (nextStatus === "resolved" || nextStatus === "cancelled") {
      await client.query(
        "update public.conversations set status='open',assigned_user_id=null,updated_at=now() where workspace_id=$1 and id=$2",
        [workspaceId, handoff.rows[0].conversation_id],
      );
    } else {
      await client.query(
        "update public.conversations set status='handed_off',assigned_user_id=$3,updated_at=now() where workspace_id=$1 and id=$2",
        [workspaceId, handoff.rows[0].conversation_id, nextAssignee !== undefined ? nextAssignee : updated.rows[0].assigned_user_id],
      );
    }
    return { kind: "updated" as const, handoff: updated.rows[0] };
  });

  if (result === null) return Response.json({ error: "Unauthorized" }, { status: 401, headers });
  if (result.kind === "forbidden") return Response.json({ error: "Active workspace membership is required." }, { status: 403, headers });
  if (result.kind === "missing") return Response.json({ error: "Handoff not found." }, { status: 404, headers });
  if (result.kind === "invalid_assignee") return Response.json({ error: "The selected person is not an active member of this workspace." }, { status: 422, headers });
  return Response.json({ handoff: result.handoff }, { headers });
}
