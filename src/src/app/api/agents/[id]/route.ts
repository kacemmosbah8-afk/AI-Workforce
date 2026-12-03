import { tenant } from "@/lib/tenant";
import { updateAgent } from "@/lib/agent-update";
import { getAgentReadiness } from "@/lib/agent-readiness";
import { isJsonRequest, isSameOriginRequest, readJsonObject } from "@/lib/request-security";

export const runtime = "nodejs";

type Context = { params: Promise<{ id: string }> };
const statuses = new Set(["draft", "active", "paused"]);
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

export async function GET(_: Request, { params }: Context) {
  const { id } = await params;
  if (!uuid.test(id)) return Response.json({ error: "Invalid employee ID." }, { status: 400 });
  const result = await tenant(async (client, workspaceId) => {
    const query = await client.query(
      "select a.*,v.instructions,v.personality,v.model_name,v.temperature,v.max_output_tokens from agents a left join agent_versions v on v.workspace_id=a.workspace_id and v.id=a.current_version_id where a.workspace_id=$1 and a.id=$2 and a.deleted_at is null",
      [workspaceId, id]
    );
    return query.rows[0] ?? null;
  });

  if (result === null) return Response.json({ error: "Unauthorized" }, { status: 401 });
  if (!result) return Response.json({ error: "Employee not found" }, { status: 404 });
  return Response.json({ agent: result });
}

export async function PATCH(request: Request, { params }: Context) {
  const { id } = await params;
  if (!uuid.test(id)) return Response.json({ error: "Invalid employee ID." }, { status: 400 });
  if (!isSameOriginRequest(request)) return Response.json({ error: "Cross-origin requests are not allowed." }, { status: 403, headers: { "Cache-Control": "private, no-store" } });
  if (!isJsonRequest(request)) return Response.json({ error: "Content-Type must be application/json." }, { status: 415, headers: { "Cache-Control": "private, no-store" } });
  const body = await readJsonObject(request, 24_000);
  if (!body) return Response.json({ error: "Invalid JSON object or request is too large." }, { status: 400, headers: { "Cache-Control": "private, no-store" } });

  const patch: Record<string, unknown> = {};
  if ("name" in body) {
    if (typeof body.name !== "string" || body.name.trim().length < 2 || body.name.trim().length > 80) {
      return Response.json({ error: "Name must be 2–80 characters" }, { status: 400 });
    }
    patch.name = body.name.trim();
  }
  if ("description" in body) {
    if (body.description !== null && (typeof body.description !== "string" || body.description.length > 2000)) {
      return Response.json({ error: "Description must be 2,000 characters or fewer" }, { status: 400 });
    }
    patch.description = typeof body.description === "string" ? body.description.trim() || null : null;
  }
  if ("status" in body) {
    if (typeof body.status !== "string" || !statuses.has(body.status)) {
      return Response.json({ error: "Status must be draft, active or paused" }, { status: 400 });
    }
    patch.status = body.status;
  }
  if ("instructions" in body) {
    if (typeof body.instructions !== "string" || body.instructions.length > 20000) {
      return Response.json({ error: "Instructions must be text up to 20,000 characters" }, { status: 400 });
    }
    patch.instructions = body.instructions;
  }
  if ("personality" in body) {
    if (!isRecord(body.personality)) return Response.json({ error: "Personality must be an object" }, { status: 400 });
    patch.personality = body.personality;
  }
  if ("model_name" in body) {
    if (typeof body.model_name !== "string" || !/^[a-zA-Z0-9._:-]{2,100}$/.test(body.model_name)) {
      return Response.json({ error: "Invalid model name" }, { status: 400 });
    }
    patch.model_name = body.model_name;
  }
  if ("temperature" in body) {
    if (typeof body.temperature !== "number" || !Number.isFinite(body.temperature) || body.temperature < 0 || body.temperature > 2) {
      return Response.json({ error: "Temperature must be between 0 and 2" }, { status: 400 });
    }
    patch.temperature = body.temperature;
  }
  if ("max_output_tokens" in body) {
    if (!Number.isInteger(body.max_output_tokens) || Number(body.max_output_tokens) < 1 || Number(body.max_output_tokens) > 16000) {
      return Response.json({ error: "Output tokens must be between 1 and 16,000" }, { status: 400 });
    }
    patch.max_output_tokens = body.max_output_tokens;
  }

  if (Object.keys(patch).length === 0) {
    return Response.json({ error: "No supported fields to update" }, { status: 400 });
  }

  const result = await tenant(async (client, workspaceId) => {
    const member = await client.query(
      "select role from public.workspace_members where workspace_id=$1 and user_id::text=current_setting('app.user_id',true) and status='active' limit 1",
      [workspaceId],
    );
    if (!["owner", "admin"].includes(member.rows[0]?.role)) return { kind: "forbidden" as const };
    if (patch.status === "active") {
      const readiness = await getAgentReadiness(client, workspaceId, id);
      if (!readiness) return { kind: "missing" as const };
      if (!readiness.ready) return { kind: "blocked" as const, readiness };
    }
    const agent = await updateAgent(client, workspaceId, id, patch);
    return agent ? { kind: "updated" as const, agent } : { kind: "missing" as const };
  });
  if (result === null) return Response.json({ error: "Unauthorized" }, { status: 401 });
  if (result.kind === "forbidden") return Response.json({ error: "Only workspace owners and admins can manage AI employees." }, { status: 403 });
  if (result.kind === "missing") return Response.json({ error: "Employee not found" }, { status: 404 });
  if (result.kind === "blocked") return Response.json({ error: "Employee is not ready to activate", readiness: result.readiness }, { status: 409 });
  return Response.json({ agent: result.agent });
}

export async function DELETE(request: Request, { params }: Context) {
  const { id } = await params;
  if (!uuid.test(id)) return Response.json({ error: "Invalid employee ID." }, { status: 400 });
  if (!isSameOriginRequest(request)) return Response.json({ error: "Cross-origin requests are not allowed." }, { status: 403, headers: { "Cache-Control": "private, no-store" } });
  const result = await tenant(async (client, workspaceId) => {
    const member = await client.query(
      "select role from public.workspace_members where workspace_id=$1 and user_id::text=current_setting('app.user_id',true) and status='active' limit 1",
      [workspaceId],
    );
    if (!["owner", "admin"].includes(member.rows[0]?.role)) return { forbidden: true as const };
    const query = await client.query(
      "update agents set deleted_at=now(),status='archived',updated_at=now() where workspace_id=$1 and id=$2 and deleted_at is null returning id",
      [workspaceId, id]
    );
    return query.rows[0] ?? null;
  });
  if (result === null) return Response.json({ error: "Unauthorized" }, { status: 401 });
  if ("forbidden" in result) return Response.json({ error: "Only workspace owners and admins can archive AI employees." }, { status: 403 });
  if (!result) return Response.json({ error: "Employee not found" }, { status: 404 });
  return Response.json({ deleted: true });
}
