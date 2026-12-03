import { tenant } from "@/lib/tenant";
import { assertPlanFeature } from "@/lib/usage";
import { isJsonRequest, isSameOriginRequest, readJsonObject } from "@/lib/request-security";

export const runtime = "nodejs";
const headers = { "Cache-Control": "private, no-store" };
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export async function GET() {
  const result = await tenant(async (client, workspaceId) => ({
    configured: Boolean(process.env.RETELL_API_KEY),
    employees: (await client.query(
      "select id,name,settings->>'retell_agent_id' as retell_agent_id,settings->>'retell_from_number' as retell_from_number from public.agents where workspace_id=$1 and deleted_at is null order by created_at desc",
      [workspaceId],
    )).rows,
  }));
  return result === null
    ? Response.json({ error: "Unauthorized" }, { status: 401, headers })
    : Response.json({ provider: "retell", api_key_configured: result.configured, employees: result.employees }, { headers });
}

export async function POST(request: Request) {
  if (!isSameOriginRequest(request)) return Response.json({ error: "Cross-origin requests are not allowed." }, { status: 403, headers });
  if (!isJsonRequest(request)) return Response.json({ error: "Content-Type must be application/json." }, { status: 415, headers });
  const body = await readJsonObject(request, 3_000);
  if (!body) return Response.json({ error: "Invalid JSON object or request is too large." }, { status: 400, headers });
  const id = typeof body?.agent_id === "string" ? body.agent_id.trim() : "";
  const retellId = typeof body?.retell_agent_id === "string" ? body.retell_agent_id.trim() : "";
  const from = typeof body?.from_number === "string" ? body.from_number.trim() : "";
  if (!uuid.test(id) || !/^agent_[a-zA-Z0-9_-]{4,120}$/.test(retellId) || !/^\+[1-9]\d{7,14}$/.test(from)) {
    return Response.json({ error: "Choose an employee and provide a valid platform-provisioned voice agent and phone number." }, { status: 400, headers });
  }
  if (!process.env.RETELL_API_KEY) return Response.json({ error: "Voice calling is not configured on the platform." }, { status: 503, headers });

  try {
    const result = await tenant(async (client, workspaceId) => {
      const member = await client.query(
        `select role from public.workspace_members
          where workspace_id=$1 and user_id::text=current_setting('app.user_id',true) and status='active'
          limit 1`,
        [workspaceId],
      );
      if (!["owner", "admin"].includes(member.rows[0]?.role)) return { forbidden: true as const };
      await assertPlanFeature(client, workspaceId, "voice");
      const updated = await client.query(
        "update public.agents set settings=coalesce(settings,'{}'::jsonb)||$3::jsonb,updated_at=now() where workspace_id=$1 and id=$2 and deleted_at is null returning id,name,settings",
        [workspaceId, id, JSON.stringify({ retell_agent_id: retellId, retell_from_number: from })],
      );
      return updated.rows[0] ? { employee: updated.rows[0] } : { missing: true as const };
    });
    if (result === null) return Response.json({ error: "Unauthorized" }, { status: 401, headers });
    if ("forbidden" in result) return Response.json({ error: "Only workspace owners and admins can configure voice." }, { status: 403, headers });
    if ("missing" in result) return Response.json({ error: "AI employee not found." }, { status: 404, headers });
    return Response.json({ employee: result.employee, provider: "retell", configured: true }, { headers });
  } catch (error) {
    if (error && typeof error === "object" && "code" in error && error.code === "PLAN_FEATURE_REQUIRED") {
      return Response.json({ error: "Voice calling is not included in the current workspace plan.", code: "PLAN_FEATURE_REQUIRED" }, { status: 402, headers });
    }
    throw error;
  }
}
