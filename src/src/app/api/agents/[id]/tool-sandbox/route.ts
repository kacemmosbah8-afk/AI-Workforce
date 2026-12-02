import { tenant } from "@/lib/tenant";
import { createSandboxSimulation, SANDBOX_SIMULATION_CASES, SANDBOX_TOOL_DEFINITIONS, validateSandboxInput, type SandboxSimulationCase } from "@/lib/agent-tool-sandbox";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Context = { params: Promise<{ id: string }> };
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{12}$/i;

export async function GET(_: Request, { params }: Context) {
  const { id } = await params;
  if (!uuid.test(id)) return Response.json({ error: "Invalid employee ID." }, { status: 400 });
  const result = await tenant(async (client, workspaceId) => {
    const agent = await client.query("select id from agents where workspace_id=$1 and id=$2 and deleted_at is null", [workspaceId, id]);
    if (!agent.rows[0]) return { missing: true as const };
    const configured = await client.query(
      "select tool_key, enabled from agent_tools where workspace_id=$1 and agent_id=$2 order by tool_key",
      [workspaceId, id]
    );
    const enabled = new Set(configured.rows.filter((row: { enabled: boolean }) => row.enabled).map((row: { tool_key: string }) => row.tool_key));
    return { missing: false as const, tools: SANDBOX_TOOL_DEFINITIONS.map((tool) => ({ ...tool, configured: enabled.has(tool.key), available_in_sandbox: true })) };
  });
  if (result === null) return Response.json({ error: "Unauthorized" }, { status: 401 });
  if (result.missing) return Response.json({ error: "Employee not found." }, { status: 404 });
  return Response.json({ mode: "dry_run", tools: result.tools, live_execution_enabled: false }, { headers: { "Cache-Control": "private, no-store" } });
}

export async function POST(request: Request, { params }: Context) {
  const { id } = await params;
  const contentType = request.headers.get("content-type")?.split(";")[0].trim().toLowerCase();
  if (contentType !== "application/json") {
    return Response.json({ error: "Content-Type must be application/json." }, { status: 415, headers: { "Cache-Control": "private, no-store" } });
  }
  const origin = request.headers.get("origin");
  if (origin) {
    try {
      if (new URL(origin).origin !== new URL(request.url).origin) {
        return Response.json({ error: "Cross-origin sandbox requests are not allowed." }, { status: 403, headers: { "Cache-Control": "private, no-store" } });
      }
    } catch {
      return Response.json({ error: "Invalid request origin." }, { status: 403, headers: { "Cache-Control": "private, no-store" } });
    }
  } else if (request.headers.get("sec-fetch-site") === "cross-site") {
    return Response.json({ error: "Cross-site sandbox requests are not allowed." }, { status: 403, headers: { "Cache-Control": "private, no-store" } });
  }
  if (!uuid.test(id)) return Response.json({ error: "Invalid employee ID." }, { status: 400 });
  const declaredLength = Number(request.headers.get("content-length") || 0);
  if (Number.isFinite(declaredLength) && declaredLength > 12000) {
    return Response.json({ error: "Sandbox request is too large." }, { status: 413 });
  }
  let body: unknown;
  try {
    const rawBody = await request.text();
    if (new TextEncoder().encode(rawBody).byteLength > 12000) {
      return Response.json({ error: "Sandbox request is too large." }, { status: 413 });
    }
    body = JSON.parse(rawBody);
  } catch {
    return Response.json({ error: "Invalid JSON body." }, { status: 400 });
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) return Response.json({ error: "Provide a tool_key and input object." }, { status: 400 });
  const payload = body as { tool_key?: unknown; input?: unknown; simulation_case?: unknown };
  const unexpectedKeys = Object.keys(body as Record<string, unknown>).filter((key) => !["tool_key", "input", "simulation_case"].includes(key));
  if (unexpectedKeys.length) return Response.json({ error: `Unsupported request field(s): ${unexpectedKeys.join(", ")}.` }, { status: 400 });
  if (typeof payload.tool_key !== "string") return Response.json({ error: "tool_key is required." }, { status: 400 });
  const scenario = payload.simulation_case === undefined ? "success" : payload.simulation_case;
  if (typeof scenario !== "string" || !SANDBOX_SIMULATION_CASES.some((item) => item.key === scenario)) {
    return Response.json({ error: "Unsupported simulation_case.", allowed: SANDBOX_SIMULATION_CASES.map((item) => item.key) }, { status: 400 });
  }

  let validated: ReturnType<typeof validateSandboxInput>;
  try { validated = validateSandboxInput(payload.tool_key, payload.input); }
  catch (error) { return Response.json({ error: error instanceof Error ? error.message : "Invalid sandbox input." }, { status: 400 }); }

  const result = await tenant(async (client, workspaceId) => {
    const agent = await client.query("select id from agents where workspace_id=$1 and id=$2 and deleted_at is null", [workspaceId, id]);
    if (!agent.rows[0]) return { kind: "missing" as const };
    return { kind: "ok" as const };
  });
  if (result === null) return Response.json({ error: "Unauthorized" }, { status: 401 });
  if (result.kind === "missing") return Response.json({ error: "Employee not found." }, { status: 404 });

  return Response.json({ simulation: createSandboxSimulation(validated.key, validated.input, scenario as SandboxSimulationCase) }, { headers: { "Cache-Control": "private, no-store" } });
}
