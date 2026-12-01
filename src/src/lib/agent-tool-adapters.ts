import {
  createSandboxSimulation,
  validateSandboxInput,
  type SandboxSimulationCase,
  type SandboxToolKey,
} from "./agent-tool-sandbox.ts";

export type AgentToolMode = "dry_run" | "live";
export type AgentToolApproval = {
  approved: true;
  approved_by: string;
  workspace_id: string;
  agent_id: string;
  tool_key: SandboxToolKey;
};

export type AgentToolContext = {
  workspaceId: string;
  agentId: string;
  enabledTools: readonly SandboxToolKey[];
  mode: AgentToolMode;
  /** Must be loaded and verified by trusted server code, never copied from model input. */
  approval?: AgentToolApproval | null;
  simulationCase?: SandboxSimulationCase;
};

export type AgentToolAdapterResult = {
  status: "succeeded" | "failed";
  data?: unknown;
  error?: string;
};

export function hashAgentToolInput(input: Record<string, unknown>): string {\n  const canonical = (value: unknown): unknown => {\n    if (Array.isArray(value)) return value.map(canonical);\n    if (value && typeof value === "object") return Object.fromEntries(Object.entries(value as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b)).map(([key, item]) => [key, canonical(item)]));\n    return value;\n  };\n  return createHash("sha256").update(JSON.stringify(canonical(input))).digest("hex");\n}\n\nexport type AgentToolAdapter = {
  key: SandboxToolKey;
  execute(input: Record<string, unknown>, context: Pick<AgentToolContext, "workspaceId" | "agentId">): Promise<AgentToolAdapterResult>;
};

export type AgentToolDispatchResult =
  | { mode: "dry_run"; status: "simulated"; simulation: ReturnType<typeof createSandboxSimulation> }
  | { mode: "live"; status: "blocked"; reason: "tool_not_enabled" | "approval_required" | "approval_scope_mismatch" | "adapter_unavailable" }
  | { mode: "live"; status: "executed"; tool_key: SandboxToolKey; result: AgentToolAdapterResult };

const LIVE_ADAPTERS: Readonly<Partial<Record<SandboxToolKey, AgentToolAdapter>>> = Object.freeze({});

/**
 * Central policy boundary for all AI Employee tool calls.
 * No live adapters are registered in this release; live execution is fail-closed.
 */
export async function dispatchAgentTool(
  toolKey: string,
  rawInput: unknown,
  context: AgentToolContext,
  adapters: Readonly<Partial<Record<SandboxToolKey, AgentToolAdapter>>> = LIVE_ADAPTERS,
): Promise<AgentToolDispatchResult> {
  const validated = validateSandboxInput(toolKey, rawInput);

  if (context.mode === "dry_run") {
    return {
      mode: "dry_run",
      status: "simulated",
      simulation: createSandboxSimulation(validated.key, validated.input, context.simulationCase ?? "success"),
    };
  }

  if (!context.enabledTools.includes(validated.key)) {
    return { mode: "live", status: "blocked", reason: "tool_not_enabled" };
  }

  const approval = context.approval;
  if (!approval) return { mode: "live", status: "blocked", reason: "approval_required" };
  if (
    approval.approved !== true ||
    typeof approval.approved_by !== "string" ||\n    !approval.approved_by.trim() ||
    approval.workspace_id !== context.workspaceId ||
    approval.agent_id !== context.agentId ||
    approval.tool_key !== validated.key
  ) {
    return { mode: "live", status: "blocked", reason: "approval_scope_mismatch" };
  }

  if (!context.consumeApproval) {\n    return { mode: "live", status: "blocked", reason: "approval_scope_mismatch" };\n  }\n  const consumed = await context.consumeApproval(approval.approval_id, inputHash);\n  if (!consumed) return { mode: "live", status: "blocked", reason: "approval_scope_mismatch" };\n\n  const adapter = adapters[validated.key];
  if (!adapter || adapter.key !== validated.key) {
    return { mode: "live", status: "blocked", reason: "adapter_unavailable" };
  }

  const result = await adapter.execute(validated.input, {
    workspaceId: context.workspaceId,
    agentId: context.agentId,
  });
  return { mode: "live", status: "executed", tool_key: validated.key, result };
}
