import { tenant } from "@/lib/tenant";
import { isJsonRequest, isSameOriginRequest, readJsonObject } from "@/lib/request-security";

export const runtime = "nodejs";
type Context = { params: Promise<{ id: string; alertId: string }> };

export async function PATCH(request: Request, { params }: Context) {
  const { id, alertId } = await params;
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
  if (!uuid.test(id) || !uuid.test(alertId)) return Response.json({ error: "Invalid employee or alert ID." }, { status: 400 });
  if (!isSameOriginRequest(request)) return Response.json({ error: "Cross-origin requests are not allowed." }, { status: 403 });
  if (!isJsonRequest(request)) return Response.json({ error: "Content-Type must be application/json." }, { status: 415 });
  const body = await readJsonObject(request, 1_000);
  if (!body) return Response.json({ error: "Invalid JSON object or request is too large." }, { status: 400 });
  const status = body.status;
  if (status !== "acknowledged" && status !== "resolved") return Response.json({ error: "Status must be acknowledged or resolved." }, { status: 400 });
  const result = await tenant(async (client, workspaceId) => {
    const updated = await client.query(
      "update agent_quality_alerts set status=$4,acknowledged_by=case when $4='acknowledged' then nullif(current_setting('app.user_id',true),'')::uuid else acknowledged_by end,acknowledged_at=case when $4='acknowledged' then coalesce(acknowledged_at,now()) else acknowledged_at end,resolved_at=case when $4='resolved' then now() else resolved_at end where workspace_id=$1 and agent_id=$2 and id=$3 and status<>'resolved' returning id,status,acknowledged_at,resolved_at",
      [workspaceId,id,alertId,status]
    );
    return updated.rows[0] ?? null;
  });
  if (result === null) return Response.json({ error: "Alert not found" }, { status: 404 });
  return Response.json({ alert: result }, { headers: { "Cache-Control": "private, no-store" } });
}
