import { tenant } from "@/lib/tenant";
import { isJsonRequest, isSameOriginRequest, readJsonObject } from "@/lib/request-security";

export const runtime = "nodejs";
const headers = { "Cache-Control": "private, no-store" };
const priorities = new Set(["low", "normal", "high", "urgent"]);

export async function GET() {
  const result = await tenant(async (client, workspaceId) => {
    const rows = await client.query(
      `select t.*,p.full_name as assigned_user_name,p.email as assigned_user_email
         from public.business_tasks t
         left join public.profiles p on p.id=t.assigned_user_id
        where t.workspace_id=$1 order by t.created_at desc limit 100`,
      [workspaceId],
    );
    const members = await client.query(
      `select m.user_id,p.full_name,p.email,m.role
         from public.workspace_members m
         join public.profiles p on p.id=m.user_id
        where m.workspace_id=$1 and m.status='active'
        order by coalesce(p.full_name,p.email) asc`,
      [workspaceId],
    );
    return { tasks: rows.rows, members: members.rows };
  });
  return result === null
    ? Response.json({ error: "Unauthorized" }, { status: 401, headers })
    : Response.json(result, { headers });
}

export async function POST(request: Request) {
  if (!isSameOriginRequest(request)) return Response.json({ error: "Cross-origin requests are not allowed." }, { status: 403, headers });
  if (!isJsonRequest(request)) return Response.json({ error: "Content-Type must be application/json." }, { status: 415, headers });
  const input = await readJsonObject(request, 8_000);
  if (!input) return Response.json({ error: "Invalid JSON object or request is too large." }, { status: 400, headers });
  const allowedKeys = new Set(["title", "description", "priority", "due_at", "assigned_user_id"]);
  if (Object.keys(input).some((key) => !allowedKeys.has(key))) {
    return Response.json({ error: "Unsupported task fields." }, { status: 400, headers });
  }
  const title = typeof input.title === "string" ? input.title.trim() : "";
  const description = typeof input.description === "string" ? input.description.trim() : "";
  const priority = input.priority ?? "normal";
  const dueAt = input.due_at ?? null;

  if (title.length < 2 || title.length > 160) return Response.json({ error: "Task title must be between 2 and 160 characters." }, { status: 400, headers });
  if (description.length > 4000) return Response.json({ error: "Task description must be 4,000 characters or fewer." }, { status: 400, headers });
  if (typeof priority !== "string" || !priorities.has(priority)) return Response.json({ error: "Invalid task priority." }, { status: 400, headers });
  if (dueAt !== null && (typeof dueAt !== "string" || dueAt.length > 64 || !Number.isFinite(Date.parse(dueAt)))) {
    return Response.json({ error: "Invalid due date." }, { status: 400, headers });
  }
  const assigneeId = input.assigned_user_id === undefined ? null : input.assigned_user_id;
  if (assigneeId !== null && (typeof assigneeId !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(assigneeId))) {
    return Response.json({ error: "Invalid task assignee." }, { status: 400, headers });
  }

  const result = await tenant(async (client, workspaceId) => {
    if (assigneeId) {
      const member = await client.query(
        "select 1 from public.workspace_members where workspace_id=$1 and user_id=$2 and status='active' limit 1",
        [workspaceId, assigneeId],
      );
      if (!member.rows[0]) return { invalid_assignee: true as const };
    }
    const inserted = await client.query(
      `insert into public.business_tasks(workspace_id,title,description,priority,due_at,assigned_user_id,created_by)
       values($1,$2,$3,$4,$5,$6,NULLIF(current_setting('app.user_id',true),'')::uuid)
       returning *`,
      [workspaceId, title, description || null, priority, dueAt, assigneeId],
    );
    const details = await client.query(
      "select t.*,p.full_name as assigned_user_name,p.email as assigned_user_email from public.business_tasks t left join public.profiles p on p.id=t.assigned_user_id where t.workspace_id=$1 and t.id=$2",
      [workspaceId, inserted.rows[0].id],
    );
    return { task: details.rows[0] };
  });
  if (result === null) return Response.json({ error: "Unauthorized" }, { status: 401, headers });
  if ("invalid_assignee" in result) return Response.json({ error: "Choose an active member of this workspace." }, { status: 422, headers });
  return Response.json({ task: result.task }, { status: 201, headers });
}
