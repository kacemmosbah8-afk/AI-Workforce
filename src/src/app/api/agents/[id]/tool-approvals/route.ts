import { randomUUID } from "node:crypto";
import { tenant } from "@/lib/tenant";
import { hashAgentToolInput, dispatchAgentTool } from "@/lib/agent-tool-adapters";
import { createDatabaseAgentToolAdapters } from "@/lib/agent-tool-db-adapters";
import { getAgentToolApprovalContext } from "@/lib/agent-tool-approval-store";
import type { SandboxToolKey } from "@/lib/agent-tool-sandbox";
import { validateSandboxInput } from "@/lib/agent-tool-sandbox";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string }> };
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const privateHeaders = { "Cache-Control": "private, no-store" };

function sameOrigin(request: Request): boolean {
  const origin = request.headers.get("origin");
  if (origin) {
    try { return new URL(origin).origin === new URL(request.url).origin; }
    catch { return false; }
  }
  return request.headers.get("sec-fetch-site") !== "cross-site";
}

async function readBody(request: Request): Promise<{ body: Record<string, unknown> } | { error: string; status: number }> {
  if (request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json") {
    return { error: "Content-Type must be application/json.", status: 415 };
  }
  if (!sameOrigin(request)) return { error: "Cross-origin requests are not allowed.", status: 403 };
  const declared = Number(request.headers.get("content-length") || 0);
  if (declared > 12000) return { error: "Request is too large.", status: 413 };
  try {
    const raw = await request.text();
    if (new TextEncoder().encode(raw).byteLength > 12000) return { error: "Request is too large.", status: 413 };
    const value = JSON.parse(raw);
    if (!value || typeof value !== "object" || Array.isArray(value)) return { error: "A JSON object is required.", status: 400 };
    return { body: value as Record<string, unknown> };
  } catch {
    return { error: "Invalid JSON body.", status: 400 };
  }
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
        where workspace_id=$1
          and user_id::text=current_setting('app.user_id',true)
          and status='active'
        limit 1`,
      [workspaceId],
    );
    const rows = await client.query(
      `select id, tool_key, input_payload,
              case when status in ('pending','approved') and expires_at <= now() then 'expired' else status end as status,
              requested_by, approved_by, expires_at, approved_at, rejected_at, consumed_at, created_at
         from public.agent_tool_approvals
        where workspace_id=$1 and agent_id=$2
        order by created_at desc
        limit 50`,
      [workspaceId, id],
    );
    const canApprove = ["owner", "admin"].includes(member.rows[0]?.role);
    return { missing: false as const, can_approve: canApprove, approvals: rows.rows.map(({ input_payload, ...row }: any) => ({ ...row, preview: canApprove ? input_payload : null })) };
  });
  if (result === null) return Response.json({ error: "Unauthorized" }, { status: 401, headers: privateHeaders });
  if (result.missing) return Response.json({ error: "Employee not found." }, { status: 404, headers: privateHeaders });
  return Response.json({ approvals: result.approvals, can_approve: result.can_approve }, { headers: privateHeaders });
}

export async function POST(request: Request, { params }: Context) {
  const { id } = await params;
  if (!uuid.test(id)) return Response.json({ error: "Invalid employee ID." }, { status: 400, headers: privateHeaders });
  const parsed = await readBody(request);
  if ("error" in parsed) return Response.json({ error: parsed.error }, { status: parsed.status, headers: privateHeaders });
  const keys = Object.keys(parsed.body);
  if (keys.some((key) => !["tool_key", "input"].includes(key)) || typeof parsed.body.tool_key !== "string") {
    return Response.json({ error: "Only tool_key and input are accepted." }, { status: 400, headers: privateHeaders });
  }
  let validated: ReturnType<typeof validateSandboxInput>;
  try { validated = validateSandboxInput(parsed.body.tool_key, parsed.body.input); }
  catch (error) { return Response.json({ error: error instanceof Error ? error.message : "Invalid tool input." }, { status: 400, headers: privateHeaders }); }

  const requestKey = request.headers.get("idempotency-key")?.trim().slice(0, 128) || randomUUID();
  if (requestKey.length < 8) return Response.json({ error: "Idempotency-Key must contain at least 8 characters." }, { status: 400, headers: privateHeaders });
  const inputHash = hashAgentToolInput(validated.input);
  const result = await tenant(async (client, workspaceId) => {
    const agent = await client.query(
      "select id from public.agents where workspace_id=$1 and id=$2 and deleted_at is null",
      [workspaceId, id],
    );
    if (!agent.rows[0]) return { kind: "missing" as const };
    const enabled = await client.query(
      "select 1 from public.agent_tools where workspace_id=$1 and agent_id=$2 and tool_key=$3 and enabled=true",
      [workspaceId, id, validated.key],
    );
    if (!enabled.rows[0]) return { kind: "disabled" as const };
    const user = await client.query("select current_setting('app.user_id',true)::uuid as user_id");
    const inserted = await client.query(
      `insert into public.agent_tool_approvals
         (workspace_id,agent_id,tool_key,input_hash,input_payload,request_key,requested_by,expires_at)
       values ($1,$2,$3,$4,$5::jsonb,$6,$7,now()+interval '15 minutes')
       on conflict (workspace_id,agent_id,request_key) do nothing
       returning id,tool_key,status,expires_at,created_at`,
      [workspaceId, id, validated.key, inputHash, JSON.stringify(validated.input), requestKey, user.rows[0]?.user_id ?? null],
    );
    if (inserted.rows[0]) return { kind: "created" as const, approval: inserted.rows[0] };
    const existing = await client.query(
      "select id,tool_key,status,expires_at,created_at from public.agent_tool_approvals where workspace_id=$1 and agent_id=$2 and request_key=$3",
      [workspaceId, id, requestKey],
    );
    return { kind: "existing" as const, approval: existing.rows[0] };
  });
  if (result === null) return Response.json({ error: "Unauthorized" }, { status: 401, headers: privateHeaders });
  if (result.kind === "missing") return Response.json({ error: "Employee not found." }, { status: 404, headers: privateHeaders });
  if (result.kind === "disabled") return Response.json({ error: "Enable this tool for the employee before requesting approval." }, { status: 409, headers: privateHeaders });
  return Response.json({ approval: result.approval, idempotent_replay: result.kind === "existing" }, { status: result.kind === "created" ? 201 : 200, headers: privateHeaders });
}

export async function PATCH(request: Request, { params }: Context) {
  const { id } = await params;
  if (!uuid.test(id)) return Response.json({ error: "Invalid employee ID." }, { status: 400, headers: privateHeaders });
  const parsed = await readBody(request);
  if ("error" in parsed) return Response.json({ error: parsed.error }, { status: parsed.status, headers: privateHeaders });
  if (Object.keys(parsed.body).some((key) => !["approval_id", "action"].includes(key)) ||
      typeof parsed.body.approval_id !== "string" || !uuid.test(parsed.body.approval_id) ||
      (parsed.body.action !== "approve" && parsed.body.action !== "reject")) {
    return Response.json({ error: "Provide a valid approval_id and approve/reject action." }, { status: 400, headers: privateHeaders });
  }

  const action = parsed.body.action;
  let result;
  try {
    result = await tenant(async (client, workspaceId) => {
      const agent = await client.query(
        "select id from public.agents where workspace_id=$1 and id=$2 and deleted_at is null",
        [workspaceId, id],
      );
      if (!agent.rows[0]) return { kind: "missing" as const };
      const member = await client.query(
        `select m.role, m.user_id
           from public.workspace_members m
          where m.workspace_id=$1
            and m.user_id::text=current_setting('app.user_id',true)
            and m.status='active'
          limit 1`,
        [workspaceId],
      );
      if (!["owner", "admin"].includes(member.rows[0]?.role)) return { kind: "forbidden" as const };

      const decided = await client.query(
        "select * from public.decide_agent_tool_approval($1::uuid,$2::uuid,$3::uuid,$4::text)",
        [parsed.body.approval_id, workspaceId, id, action],
      );
      if (!decided.rows[0]) {
        const current = await client.query(
          "select id,status,expires_at from public.agent_tool_approvals where workspace_id=$1 and agent_id=$2 and id=$3",
          [workspaceId, id, parsed.body.approval_id],
        );
        return current.rows[0]
          ? { kind: "conflict" as const, approval: current.rows[0] }
          : { kind: "approval_missing" as const };
      }

      if (action === "reject") {
        return { kind: "updated" as const, approval: decided.rows[0], execution: null };
      }

      const stored = await client.query(
        "select tool_key from public.agent_tool_approvals where workspace_id=$1 and agent_id=$2 and id=$3 and status='approved'",
        [workspaceId, id, parsed.body.approval_id],
      );
      const toolKey = stored.rows[0]?.tool_key as SandboxToolKey | undefined;
      if (!toolKey) return { kind: "blocked" as const, reason: "approval_payload_unavailable" };
      const configured = await client.query(
        "select tool_key from public.agent_tools where workspace_id=$1 and agent_id=$2 and enabled=true",
        [workspaceId, id],
      );
      const enabledTools = configured.rows.map((row: { tool_key: string }) => row.tool_key as SandboxToolKey);
      const approvalContext = await getAgentToolApprovalContext(
        client, workspaceId, id, parsed.body.approval_id, toolKey,
      );
      if (!approvalContext.approval || !approvalContext.input) {
        return { kind: "blocked" as const, reason: "approval_payload_invalid" };
      }

      const adapters = createDatabaseAgentToolAdapters(client, workspaceId, id, member.rows[0].user_id);
      const execution = await dispatchAgentTool(
        toolKey,
        approvalContext.input,
        {
          workspaceId,
          agentId: id,
          enabledTools,
          mode: "live",
          approval: approvalContext.approval,
          consumeApproval: approvalContext.consumeApproval,
        },
        adapters,
      );
      if (execution.status !== "executed") {
        return { kind: "blocked" as const, reason: execution.reason };
      }
      const finalApproval = await client.query(
        "select id,status,approved_at,consumed_at,expires_at from public.agent_tool_approvals where workspace_id=$1 and agent_id=$2 and id=$3",
        [workspaceId, id, parsed.body.approval_id],
      );
      return { kind: "executed" as const, approval: finalApproval.rows[0], execution: execution.result };
    });
  } catch {
    return Response.json(
      { error: "The action could not be completed. The transaction was rolled back; the approval can be reviewed and retried." },
      { status: 409, headers: privateHeaders },
    );
  }

  if (result === null) return Response.json({ error: "Unauthorized" }, { status: 401, headers: privateHeaders });
  if (result.kind === "missing") return Response.json({ error: "Employee not found." }, { status: 404, headers: privateHeaders });
  if (result.kind === "forbidden") return Response.json({ error: "Only workspace owners and admins may approve tool actions." }, { status: 403, headers: privateHeaders });
  if (result.kind === "approval_missing") return Response.json({ error: "Approval not found." }, { status: 404, headers: privateHeaders });
  if (result.kind === "conflict") return Response.json({ error: "Approval is expired or no longer pending.", approval: result.approval }, { status: 409, headers: privateHeaders });
  if (result.kind === "blocked") return Response.json({ error: "Approval recorded, but execution is blocked by a safety check.", reason: result.reason }, { status: 409, headers: privateHeaders });
  return Response.json({ approval: result.approval, execution: result.execution }, { headers: privateHeaders });
}
