import { tenant } from "@/lib/tenant";

export const runtime = "nodejs";
const headers = { "Cache-Control": "private, no-store" };
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const allowed = new Set(["open", "in_progress", "waiting", "completed", "cancelled"]);
type Context = { params: Promise<{ id: string }> };

export async function PATCH(request: Request, { params }: Context) {
  const { id } = await params;
  if (!uuid.test(id)) return Response.json({ error: "Invalid task ID." }, { status: 400, headers });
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
  if (!body || typeof body !== "object" || Array.isArray(body)) return Response.json({ error: "Invalid request body." }, { status: 400, headers });
  const input = body as Record<string, unknown>;
  if (Object.keys(input).length < 1 || Object.keys(input).some((key) => !["status", "assigned_user_id"].includes(key))) {
    return Response.json({ error: "Provide a task status and/or assignee." }, { status: 422, headers });
  }
  const status = input.status === undefined ? null : input.status;
  if (status !== null && (typeof status !== "string" || !allowed.has(status))) {
    return Response.json({ error: "Invalid task status." }, { status: 422, headers });
  }
  const hasAssignee = Object.prototype.hasOwnProperty.call(input, "assigned_user_id");
  const assigneeId = hasAssignee ? input.assigned_user_id : null;
  if (hasAssignee && assigneeId !== null &&
      (typeof assigneeId !== "string" || !uuid.test(assigneeId))) {
    return Response.json({ error: "Invalid task assignee." }, { status: 422, headers });
  }

  const result = await tenant(async (client, workspaceId) => {
    if (assigneeId) {
      const member = await client.query(
        "select 1 from public.workspace_members where workspace_id=$1 and user_id=$2 and status='active' limit 1",
        [workspaceId, assigneeId],
      );
      if (!member.rows[0]) return { invalid_assignee: true as const };
    }
    const updated = await client.query(
      `update public.business_tasks
          set status=coalesce($1,status),
              assigned_user_id=case when $2 then $3::uuid else assigned_user_id end,
              completed_at=case when $1='completed' then coalesce(completed_at,now())
                                when $1 is not null then null else completed_at end,
              updated_at=now()
        where id=$4 and workspace_id=$5
        returning *`,
      [status, hasAssignee, assigneeId, id, workspaceId],
    );
    if (!updated.rows[0]) return { task: null as const };
    const details = await client.query(
      "select t.*,p.full_name as assigned_user_name,p.email as assigned_user_email from public.business_tasks t left join public.profiles p on p.id=t.assigned_user_id where t.workspace_id=$1 and t.id=$2",
      [workspaceId, id],
    );
    return { task: details.rows[0] };
  });
  if (result === null) return Response.json({ error: "Unauthorized" }, { status: 401, headers });
  if ("invalid_assignee" in result) return Response.json({ error: "Choose an active member of this workspace." }, { status: 422, headers });
  if (!result.task) return Response.json({ error: "Task not found." }, { status: 404, headers });
  return Response.json({ task: result.task }, { headers });
}
