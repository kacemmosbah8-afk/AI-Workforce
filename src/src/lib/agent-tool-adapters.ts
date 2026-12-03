import { createHash } from "node:crypto";
import {
  createSandboxSimulation,
  validateSandboxInput,
  type SandboxSimulationCase,
  type SandboxToolKey,
} from "./agent-tool-sandbox.ts";

export type AgentToolMode = "dry_run" | "live" | "automatic";

export type AgentToolApproval = {
  approved: true;
  approval_id: string;
  approved_by: string;
  workspace_id: string;
  agent_id: string;
  tool_key: SandboxToolKey;
  input_hash: string;
  expires_at: string;
};

export type AgentToolContext = {
  workspaceId: string;
  agentId: string;
  enabledTools: readonly SandboxToolKey[];
  mode: AgentToolMode;
  /** Loaded and verified by trusted server code, never copied from model input. */
  approval?: AgentToolApproval | null;
  /** Atomically consumes the approval in persistent storage; server-owned only. */
  consumeApproval?: (approvalId: string, inputHash: string) => Promise<boolean>;
  simulationCase?: SandboxSimulationCase;
};

export type AgentToolAdapterResult = {
  status: "succeeded" | "failed";
  data?: unknown;
  error?: string;
};

export type AgentToolAdapter = {
  key: SandboxToolKey;
  execute(
    input: Record<string, unknown>,
    context: Pick<AgentToolContext, "workspaceId" | "agentId">,
  ): Promise<AgentToolAdapterResult>;
};

export type AgentToolDispatchResult =
  | { mode: "dry_run"; status: "simulated"; simulation: ReturnType<typeof createSandboxSimulation> }
  | { mode: "live" | "automatic"; status: "blocked"; reason: "tool_not_enabled" | "approval_required" | "approval_scope_mismatch" | "adapter_unavailable" }
  | { mode: "live" | "automatic"; status: "executed"; tool_key: SandboxToolKey; result: AgentToolAdapterResult };

const AUTOMATIC_EXECUTION_ALLOWLIST = new Set<SandboxToolKey>([
  "crm.contact.update",
  "crm.deal.create",
  "appointments.book",
  "tasks.create",
  "conversations.handoff",
]);

const LIVE_ADAPTERS: Readonly<Partial<Record<SandboxToolKey, AgentToolAdapter>>> = Object.freeze({});

/** Stable SHA-256 binding between an approval and the exact normalized action input. */
export function hashAgentToolInput(input: Record<string, unknown>): string {
  const canonical = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(canonical);
    if (value && typeof value === "object") {
      return Object.fromEntries(
        Object.entries(value as Record<string, unknown>)
          .sort(([left], [right]) => left.localeCompare(right))
          .map(([key, item]) => [key, canonical(item)]),
      );
    }
    return value;
  };
  return createHash("sha256").update(JSON.stringify(canonical(input))).digest("hex");
}

/**
 * Central policy boundary for AI Employee tool calls.
 * Automatic execution is restricted to an explicit safe-tool allowlist; approval-based live execution requires a verified one-time approval.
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
    return { mode: context.mode === "automatic" ? "automatic" : "live", status: "blocked", reason: "tool_not_enabled" };
  }

  if (context.mode === "automatic") {
    if (!AUTOMATIC_EXECUTION_ALLOWLIST.has(validated.key)) {
      return { mode: "automatic", status: "blocked", reason: "approval_required" };
    }
    const adapter = adapters[validated.key];
    if (!adapter || adapter.key !== validated.key) {
      return { mode: "automatic", status: "blocked", reason: "adapter_unavailable" };
    }
    const result = await adapter.execute(validated.input, {
      workspaceId: context.workspaceId,
      agentId: context.agentId,
    });
    if (result.status !== "succeeded") {
      throw new Error("Agent tool adapter reported a failed execution.");
    }
    return { mode: "automatic", status: "executed", tool_key: validated.key, result };
  }

  const approval = context.approval;
  if (!approval) return { mode: "live", status: "blocked", reason: "approval_required" };

  const inputHash = hashAgentToolInput(validated.input);
  if (
    approval.approved !== true ||
    typeof approval.approval_id !== "string" ||
    !approval.approval_id.trim() ||
    typeof approval.approved_by !== "string" ||
    !approval.approved_by.trim() ||
    approval.workspace_id !== context.workspaceId ||
    approval.agent_id !== context.agentId ||
    approval.tool_key !== validated.key ||
    approval.input_hash !== inputHash ||
    !Number.isFinite(Date.parse(approval.expires_at)) ||
    Date.parse(approval.expires_at) <= Date.now()
  ) {
    return { mode: "live", status: "blocked", reason: "approval_scope_mismatch" };
  }

  const adapter = adapters[validated.key];
  if (!adapter || adapter.key !== validated.key) {
    return { mode: "live", status: "blocked", reason: "adapter_unavailable" };
  }

  if (!context.consumeApproval) {
    return { mode: "live", status: "blocked", reason: "approval_scope_mismatch" };
  }
  const consumed = await context.consumeApproval(approval.approval_id, inputHash);
  if (!consumed) return { mode: "live", status: "blocked", reason: "approval_scope_mismatch" };

  const result = await adapter.execute(validated.input, {
    workspaceId: context.workspaceId,
    agentId: context.agentId,
  });
  if (result.status !== "succeeded") {
    throw new Error("Agent tool adapter reported a failed execution.");
  }
  return { mode: "live", status: "executed", tool_key: validated.key, result };
}
