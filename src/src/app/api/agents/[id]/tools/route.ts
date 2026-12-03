import { tenant } from "@/lib/tenant";
import { SANDBOX_TOOL_DEFINITIONS } from "@/lib/agent-tool-sandbox";
import type { SandboxToolKey } from "@/lib/agent-tool-sandbox";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Context = { params: Promise<{ id: string }> };
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const privateHeaders = { "Cache-Control": "private, no-store" };
const allowedKeys = new Set(SANDBOX_TOOL_DEFINITIONS.map((tool) => tool.key));
const automaticKeys = new Set(["crm.contact.update", "crm.deal.create", "appointments.book", "tasks.create", "conversations.handoff"]);

function sameOrigin(request: Request) {
  const origin = request.headers.get("origin");
  if (origin) {
    try { return new URL(origin).origin === new URL(request.url).origin; }
    catch { return false; }
  }
  return request.headers.get("sec-fetch-site") !== "cross-site";
}

export async function GET(_: Request, { params }: Context) {
  const { id } = await params;
  if (!uuid.test(id)) return Response.json({ error: "Invalid employee ID." }, { status: 400, headers: privateHeaders });
  const result = await tenant(async (client, workspaceId) => {
    const agent = await client.query(
      "select id from public.agents where workspace_id=$1 and id=$2 and deleted_at is null",
      [workspaceId, id],
    );
    if (!agent.rows[0]) return { missing: true as const };
    const member = await client.query(
      `select role from public.workspace_members
        where workspace_id=$1 and user_id::text=current_setting('app.user_id',true) and status='active'
        limit 1`,
      [workspaceId],
    );
    const configured = await client.query(
      "select tool_key,enabled,config from public.agent_tools where workspace_id=$1 and agent_id=$2",
      [workspaceId, id],
    );
    const settings = new Map(configured.rows.map((row: { tool_key: string; enabled: boolean; config: Record<string, unknown> | null }) => [row.tool_key, row]));
    return {
      missing: false as const,
      can_configure: ["owner", "admin"].includes(member.rows[0]?.role),
      tools: SANDBOX_TOOL_DEFINITIONS.map((tool) => ({
        key: tool.key,
        label: tool.label,
        description: tool.description,
        enabled: settings.get(tool.key)?.enabled === true,
        execution_mode: settings.get(tool.key)?.config?.execution_mode === "automatic" ? "automatic" : "approval_required",
      })),
    };
  });
  if (result === null) return Response.json({ error: "Unauthorized" }, { status: 401, headers: privateHeaders });
  if (result.missing) return Response.json({ error: "Employee not found." }, { status: 404, headers: privateHeaders });
  return Response.json({ tools: result.tools, can_configure: result.can_configure }, { headers: privateHeaders });
}

export async function PATCH(request: Request, { params }: Context) {
  const { id } = await params;
  if (!uuid.test(id)) return Response.json({ error: "Invalid employee ID." }, { status: 400, headers: privateHeaders });
  if (request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json") {
    return Response.json({ error: "Content-Type must be application/json." }, { status: 415, headers: privateHeaders });
  }
  if (!sameOrigin(request)) return Response.json({ error: "Cross-origin requests are not allowed." }, { status: 403, headers: privateHeaders });
  const declared = Number(request.headers.get("content-length") || 0);
  if (declared > 2000) return Response.json({ error: "Request is too large." }, { status: 413, headers: privateHeaders });
  let body: unknown;
  try {
    const raw = await request.text();
    if (new TextEncoder().encode(raw).byteLength > 2000) return Response.json({ error: "Request is too large." }, { status: 413, headers: privateHeaders });
    body = JSON.parse(raw);
  } catch {
    return Response.json({ error: "Invalid JSON body." }, { status: 400, headers: privateHeaders });
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) return Response.json({ error: "A JSON object is required." }, { status: 400, headers: privateHeaders });
  const payload = body as Record<string, unknown>;
  const hasEnabled = Object.prototype.hasOwnProperty.call(payload, "enabled");
  const hasExecutionMode = Object.prototype.hasOwnProperty.call(payload, "execution_mode");
  if (Object.keys(payload).some((key) => !["tool_key", "enabled", "execution_mode"].includes(key)) ||
      typeof payload.tool_key !== "string" || !allowedKeys.has(payload.tool_key as SandboxToolKey) ||
      (!hasEnabled && !hasExecutionMode) || (hasEnabled && typeof payload.enabled !== "boolean") ||
      (hasExecutionMode && !["approval_required", "automatic"].includes(String(payload.execution_mode)))) {
    return Response.json({ error: "Provide a supported tool_key and enabled and/or execution_mode setting." }, { status: 400, headers: privateHeaders });
  }
  if (payload.execution_mode === "automatic" && !automaticKeys.has(payload.tool_key as SandboxToolKey)) {
    return Response.json({ error: "This high-impact action must remain approval-based. Automatic execution is not available for this tool." }, { status: 400, headers: privateHeaders });
  }

  const result = await tenant(async (client, workspaceId) => {
    const agent = await client.query(
      "select id from public.agents where workspace_id=$1 and id=$2 and deleted_at is null",
      [workspaceId, id],
    );
    if (!agent.rows[0]) return { kind: "missing" as const };
    const member = await client.query(
      `select role from public.workspace_members
        where workspace_id=$1 and user_id::text=current_setting('app.user_id',true) and status='active'
        limit 1`,
      [workspaceId],
    );
    if (!["owner", "admin"].includes(member.rows[0]?.role)) return { kind: "forbidden" as const };
    const saved = await client.query(
      `insert into public.agent_tools(workspace_id,agent_id,tool_key,enabled,config)
       values($1,$2,$3,coalesce($4::boolean,false),
         case when $5::text is null then '{}'::jsonb else jsonb_build_object('execution_mode',$5::text) end)
       on conflict(workspace_id,agent_id,tool_key)
       do update set
         enabled=coalesce($4::boolean,agent_tools.enabled),
         config=case when $5::text is null then agent_tools.config
                     else coalesce(agent_tools.config,'{}'::jsonb) || jsonb_build_object('execution_mode',$5::text) end
       returning tool_key,enabled,coalesce(config->>'execution_mode','approval_required') as execution_mode`,
      [workspaceId, id, payload.tool_key, hasEnabled ? payload.enabled : null, hasExecutionMode ? payload.execution_mode : null],
    );
    return { kind: "saved" as const, tool: saved.rows[0] };
  });
  if (result === null) return Response.json({ error: "Unauthorized" }, { status: 401, headers: privateHeaders });
  if (result.kind === "missing") return Response.json({ error: "Employee not found." }, { status: 404, headers: privateHeaders });
  if (result.kind === "forbidden") return Response.json({ error: "Only workspace owners and admins can configure employee tools." }, { status: 403, headers: privateHeaders });
  return Response.json({ tool: result.tool }, { headers: privateHeaders });
}
