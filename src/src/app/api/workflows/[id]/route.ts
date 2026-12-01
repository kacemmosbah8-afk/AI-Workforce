import { tenant } from "@/lib/tenant";
import { isJsonRequest, isSameOriginRequest } from "@/lib/request-security";

export const runtime = "nodejs";
type Context = { params: Promise<{ id: string }> };
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const headers = { "Cache-Control": "private, no-store" };

export async function PATCH(request: Request, { params }: Context) {
  const { id } = await params;
  if (!isSameOriginRequest(request)) return Response.json({ error: "Cross-origin requests are not allowed." }, { status: 403, headers });
  if (!isJsonRequest(request)) return Response.json({ error: "Content-Type must be application/json." }, { status: 415, headers });
  if (!uuid.test(id)) return Response.json({ error: "Invalid workflow ID." }, { status: 400, headers });
  let body: any;
  try {
    const raw = await request.text();
    if (new TextEncoder().encode(raw).byteLength > 3000) return Response.json({ error: "Request is too large." }, { status: 413, headers });
    body = JSON.parse(raw);
  } catch {
    return Response.json({ error: "Invalid JSON body." }, { status: 400, headers });
  }
  if (typeof body?.enabled !== "boolean") return Response.json({ error: "A boolean enabled value is required." }, { status: 400, headers });

  const result = await tenant(async (client, workspaceId) => {
    const member = await client.query(
      `select role from public.workspace_members
        where workspace_id=$1 and user_id::text=current_setting('app.user_id',true) and status='active'
        limit 1`,
      [workspaceId],
    );
    if (!["owner", "admin"].includes(member.rows[0]?.role)) return { forbidden: true as const };
    const updated = await client.query(
      "update public.workflows set enabled=$1,updated_at=now() where workspace_id=$2 and id=$3 returning *",
      [body.enabled, workspaceId, id],
    );
    return updated.rows[0] ? { workflow: updated.rows[0] } : { missing: true as const };
  });

  if (result === null) return Response.json({ error: "Unauthorized" }, { status: 401, headers });
  if ("forbidden" in result) return Response.json({ error: "Only workspace owners and admins can change automations." }, { status: 403, headers });
  if ("missing" in result) return Response.json({ error: "Workflow not found." }, { status: 404, headers });
  return Response.json({ workflow: result.workflow }, { headers });
}

export async function DELETE(request: Request, { params }: Context) {
  const { id } = await params;
  if (!isSameOriginRequest(request)) return Response.json({ error: "Cross-origin requests are not allowed." }, { status: 403, headers });
  if (!uuid.test(id)) return Response.json({ error: "Invalid workflow ID." }, { status: 400, headers });
  const result = await tenant(async (client, workspaceId) => {
    const member = await client.query(
      `select role from public.workspace_members
        where workspace_id=$1 and user_id::text=current_setting('app.user_id',true) and status='active'
        limit 1`,
      [workspaceId],
    );
    if (!["owner", "admin"].includes(member.rows[0]?.role)) return { forbidden: true as const };
    const paused = await client.query(
      "update public.workflows set enabled=false,updated_at=now() where workspace_id=$1 and id=$2 returning id",
      [workspaceId, id],
    );
    return paused.rows[0] ? { paused: true as const } : { missing: true as const };
  });
  if (result === null) return Response.json({ error: "Unauthorized" }, { status: 401, headers });
  if ("forbidden" in result) return Response.json({ error: "Only workspace owners and admins can pause automations." }, { status: 403, headers });
  if ("missing" in result) return Response.json({ error: "Workflow not found." }, { status: 404, headers });
  return Response.json({ paused: true, history_preserved: true }, { headers });
}
