import type { PoolClient } from "pg";
import { hashAgentToolInput, type AgentToolApproval } from "./agent-tool-adapters";
import { validateSandboxInput } from "./agent-tool-sandbox";

export async function getAgentToolApprovalContext(
  client: PoolClient,
  workspaceId: string,
  agentId: string,
  approvalId: string,
  toolKey: string,
  rawInput: unknown,
): Promise<{
  approval: AgentToolApproval | null;
  consumeApproval: (id: string, inputHash: string) => Promise<boolean>;
}> {
  const validated = validateSandboxInput(toolKey, rawInput);
  const inputHash = hashAgentToolInput(validated.input);
  const result = await client.query(
    `select id, workspace_id, agent_id, tool_key, input_hash, approved_by, expires_at
       from public.agent_tool_approvals
      where workspace_id=$1 and agent_id=$2 and id=$3
        and tool_key=$4 and input_hash=$5
        and status='approved' and expires_at > now()
      limit 1`,
    [workspaceId, agentId, approvalId, validated.key, inputHash],
  );
  const row = result.rows[0];
  const approval: AgentToolApproval | null = row ? {
    approved: true,
    approval_id: row.id,
    approved_by: row.approved_by,
    workspace_id: row.workspace_id,
    agent_id: row.agent_id,
    tool_key: row.tool_key,
    input_hash: row.input_hash,
    expires_at: new Date(row.expires_at).toISOString(),
  } : null;

  return {
    approval,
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
