import { tenant } from "@/lib/tenant";
import { getAgentTemplate } from "@/lib/agent-templates";
import { assertActiveAgentLimit, PlanLimitError } from "@/lib/usage";
import { isJsonRequest, isSameOriginRequest, readJsonObject } from "@/lib/request-security";

export const runtime = "nodejs";

const allowedTypes = new Set([
  "sales",
  "customer_support",
  "reception",
  "appointment_booking",
  "operations",
  "marketing",
  "custom",
  "whatsapp_sales",
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

export async function GET() {
  const result = await tenant(async (client, workspaceId) => {
    const rows = await client.query(
      "select a.*,v.instructions,v.personality,v.model_name,v.temperature,v.max_output_tokens from agents a left join agent_versions v on v.workspace_id=a.workspace_id and v.id=a.current_version_id where a.workspace_id=$1 and a.deleted_at is null order by a.created_at desc",
      [workspaceId]
    );
    return rows.rows;
  });

  return result === null
    ? Response.json({ error: "Unauthorized" }, { status: 401 })
    : Response.json({ agents: result });
}

export async function POST(request: Request) {
  if (!isSameOriginRequest(request)) {
    return Response.json({ error: "Cross-origin requests are not allowed." }, { status: 403, headers: { "Cache-Control": "private, no-store" } });
  }
  if (!isJsonRequest(request)) {
    return Response.json({ error: "Content-Type must be application/json." }, { status: 415, headers: { "Cache-Control": "private, no-store" } });
  }
  const body = await readJsonObject(request, 24_000);
  if (!body) {
    return Response.json({ error: "Invalid JSON object or request is too large." }, { status: 400, headers: { "Cache-Control": "private, no-store" } });
  }

  const templateId = typeof body.template_id === "string" ? body.template_id : null;
  const template = templateId ? getAgentTemplate(templateId) : null;
  if (templateId && !template) {
    return Response.json({ error: "Unknown employee template" }, { status: 400 });
  }
  const name = typeof body.name === "string" ? body.name.trim() : "";
  const type = template?.agent_type ?? (typeof body.agent_type === "string" ? body.agent_type : "custom");
  const description = typeof body.description === "string" ? body.description.trim() : (template?.description ?? "");
  const instructions = typeof body.instructions === "string" ? body.instructions : (template?.instructions ?? "");
  const personality = body.personality ?? template?.personality ?? {};
  const settings = body.settings ?? {};
  const modelName = typeof body.model_name === "string" ? body.model_name : (template?.model_name ?? "gpt-5-mini");
  const temperature = body.temperature ?? template?.temperature ?? 0.4;
  const tokens = body.max_output_tokens ?? template?.max_output_tokens ?? 300;

  if (name.length < 2 || name.length > 80) {
    return Response.json({ error: "Name must be 2–80 characters" }, { status: 400 });
  }
  if (!allowedTypes.has(type)) {
    return Response.json({ error: "Unsupported employee role" }, { status: 400 });
  }
  if (description.length > 2000 || instructions.length > 20000) {
    return Response.json({ error: "Description or instructions exceed the allowed length" }, { status: 400 });
  }
  if (!isRecord(personality) || !isRecord(settings)) {
    return Response.json({ error: "Personality and settings must be objects" }, { status: 400 });
  }
  if (typeof modelName !== "string" || !/^[a-zA-Z0-9._:-]{2,100}$/.test(modelName)) {
    return Response.json({ error: "Invalid model name" }, { status: 400 });
  }
  if (typeof temperature !== "number" || !Number.isFinite(temperature) || temperature < 0 || temperature > 2 ||
      !Number.isInteger(tokens) || Number(tokens) < 1 || Number(tokens) > 16000) {
    return Response.json({ error: "Invalid model settings" }, { status: 400 });
  }

  let result: any;
  try {
    result = await tenant(async (client, workspaceId) => {
    const member = await client.query(
      "select role from public.workspace_members where workspace_id=$1 and user_id::text=current_setting('app.user_id',true) and status='active' limit 1",
      [workspaceId],
    );
    if (!["owner", "admin"].includes(member.rows[0]?.role)) return { forbidden: true as const };
    await assertActiveAgentLimit(client, workspaceId);
    const created = await client.query(
      "insert into agents(workspace_id,name,description,agent_type,status,settings) values($1,$2,$3,$4,'draft',$5::jsonb) returning *",
      [workspaceId, name, description || null, type, JSON.stringify(settings)]
    );
    const agent = created.rows[0];
    const version = await client.query(
      "insert into agent_versions(workspace_id,agent_id,version_number,instructions,personality,model_name,temperature,max_output_tokens,is_published) values($1,$2,1,$3,$4::jsonb,$5,$6,$7,false) returning id",
      [workspaceId, agent.id, instructions, JSON.stringify(personality), modelName, temperature, tokens]
    );
    await client.query(
      "update agents set current_version_id=$3 where workspace_id=$1 and id=$2",
      [workspaceId, agent.id, version.rows[0].id]
    );
    return { ...agent, current_version_id: version.rows[0].id };
    });
  } catch (error) {
    if (error instanceof PlanLimitError) {
      return Response.json({ error: error.message, code: error.code, limit: error.limit, used: error.used }, { status: 402 });
    }
    console.error("[agents:create] Failed to create AI employee", error);
    return Response.json(
      { error: "We could not create this AI employee right now. Your workspace data has not been confirmed as changed. Please retry, and contact support if the issue continues." },
      { status: 500, headers: { "Cache-Control": "private, no-store" } },
    );
  }

  if (result === null) return Response.json({ error: "Unauthorized" }, { status: 401 });
  if ("forbidden" in result) return Response.json({ error: "Only workspace owners and admins can create AI employees." }, { status: 403 });
  return Response.json({ agent: result }, { status: 201 });
}
