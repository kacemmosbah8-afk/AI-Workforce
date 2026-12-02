import type { PoolClient } from "pg";
import { hashAgentToolInput, type AgentToolApproval } from "./agent-tool-adapters.ts";
import { validateSandboxInput } from "./agent-tool-sandbox.ts";

export async function getAgentToolApprovalContext(
  client: PoolClient,
  workspaceId: string,
  agentId: string,
  approvalId: string,
  toolKey: string,
): Promise<{
  approval: AgentToolApproval | null;
  input: Record<string, unknown> | null;
  consumeApproval: (id: string, inputHash: string) => Promise<boolean>;
}> {
  const result = await client.query(
    `select id, workspace_id, agent_id, tool_key, input_hash, input_payload, approved_by, expires_at
       from public.agent_tool_approvals
      where workspace_id=$1 and agent_id=$2 and id=$3
        and tool_key=$4 and status='approved' and expires_at > now()
      limit 1`,
    [workspaceId, agentId, approvalId, toolKey],
  );
  const row = result.rows[0];
  if (!row || !row.input_payload || typeof row.input_payload !== "object" || Array.isArray(row.input_payload)) {
    return { approval: null, input: null, consumeApproval: async () => false };
  }

  let validated: ReturnType<typeof validateSandboxInput>;
  try { validated = validateSandboxInput(row.tool_key, row.input_payload); }
  catch { return { approval: null, input: null, consumeApproval: async () => false }; }
  const inputHash = hashAgentToolInput(validated.input);
  if (inputHash !== row.input_hash) {
    return { approval: null, input: null, consumeApproval: async () => false };
  }

  const approval: AgentToolApproval = {
    approved: true,
    approval_id: row.id,
    approved_by: row.approved_by,
    workspace_id: row.workspace_id,
    agent_id: row.agent_id,
    tool_key: row.tool_key,
    input_hash: row.input_hash,
    expires_at: new Date(row.expires_at).toISOString(),
  };

  return {
    approval,
    input: validated.input,
    consumeApproval: async (id, hash) => {
      if (id !== approvalId || hash !== inputHash) return false;
      const consumed = await client.query(
        "select public.consume_agent_tool_approval($1::uuid,$2::uuid,$3::uuid,$4::text,$5::text) as consumed",
        [approvalId, workspaceId, agentId, validated.key, inputHash],
      );
      return consumed.rows[0]?.consumed === true;
    },
  };
}
