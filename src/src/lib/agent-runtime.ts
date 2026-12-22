import { createHash, randomUUID } from "node:crypto";
import { assertPlanLimit, recordUsage } from "./usage.ts";
import { recordProviderUsage } from "./provider-usage.ts";
import { getAgentContext } from "./agent-context.ts";
import { getAgentFunctionTools, AGENT_TOOL_FUNCTION_KEYS } from "./agent-tool-schemas.ts";
import { hashAgentToolInput, dispatchAgentTool } from "./agent-tool-adapters.ts";
import { createDatabaseAgentToolAdapters } from "./agent-tool-db-adapters.ts";
import { validateSandboxInput } from "./agent-tool-sandbox.ts";
import { buildConversationHistory } from "./agent-conversation-history.ts";

export class AgentRuntimeError extends Error {
  readonly retryable: boolean;
  readonly code: string;

  constructor(message: string, retryable: boolean, code: string) {
    super(message);
    this.name = "AgentRuntimeError";
    this.retryable = retryable;
    this.code = code;
  }
}

type GatewayReply = {
  choices?: Array<{
    message?: {
      content?: string | null;
      tool_calls?: Array<{
        id?: string;
        function?: { name?: string; arguments?: string };
      }>;
    };
  }>;
  usage?: { total_tokens?: number; prompt_tokens?: number; completion_tokens?: number };
};

export async function makeReply(
  client: any,
  workspaceId: string,
  agentId: string,
  message: string,
  inboundMessageId?: string,
  conversationId?: string,
  contactId?: string,
  delegationContext?: string,
  deadlineAt?: number,
): Promise<string> {
  const agent = await getAgentContext(client, workspaceId, agentId, message);
  if (!agent) {
    throw new AgentRuntimeError("AI employee is unavailable in this workspace.", false, "AI_EMPLOYEE_NOT_FOUND");
  }
  const token = process.env.NEON_AI_GATEWAY_TOKEN;
  const base = process.env.NEON_AI_GATEWAY_BASE_URL;
  if (!token || !base) throw new AgentRuntimeError("AI gateway is not configured.", false, "AI_GATEWAY_NOT_CONFIGURED");

  const configured = await client.query(
    "select tool_key,config from public.agent_tools where workspace_id=$1 and agent_id=$2 and enabled=true",
    [workspaceId, agentId],
  );
  const toolSettings = new Map<string, Record<string, unknown>>(configured.rows.map((row: { tool_key: string; config: Record<string, unknown> | null }) => [row.tool_key, row.config || {}] as const));
  const enabledKeys = configured.rows.map((row: { tool_key: string }) => row.tool_key);
  const tools = getAgentFunctionTools(enabledKeys);
  const toolInstructions = tools.length
    ? "\n\nUse the available functions when a business action is needed. Actions configured for automatic execution may run immediately; all other actions create a pending owner/admin approval request. Never claim an action is completed until the platform returns a confirmed successful execution result. If approval is pending, clearly tell the customer it has not happened yet."
    : "";
  const conversationContext = [
    conversationId ? `Current conversation ID: ${conversationId}` : "",
    contactId ? `Current customer contact ID: ${contactId}` : "",
  ].filter(Boolean).join("\n");
  const contact = contactId ? await client.query(
    "select name,phone,email from public.contacts where workspace_id=$1 and id=$2 limit 1",
    [workspaceId, contactId],
  ) : { rows: [] };
  const customerContext = contact.rows[0]
    ? `Current customer profile: ${JSON.stringify(contact.rows[0])}`
    : "";
  const systemInstructions = [agent.system, toolInstructions, conversationContext, customerContext, delegationContext].filter(Boolean).join("\n\n");
  const historyResult = conversationId ? await client.query(
    `select m.external_message_id as id,m.direction,m.sender_type,m.content
       from public.messages m
      where m.workspace_id=$1 and m.conversation_id=$2
        and m.direction in ('inbound','outbound')
      order by m.created_at desc,m.id desc
      limit 12`,
    [workspaceId, conversationId],
  ) : { rows: [] };
  const conversationMessages = buildConversationHistory(
    historyResult.rows.reverse(),
    inboundMessageId,
    message,
    12,
  );

  await assertPlanLimit(client, workspaceId, "ai_requests_per_month", "ai_requests", 1);
  const estimatedTokens = Math.ceil((agent.system.length + conversationMessages.reduce((sum, item) => sum + item.content.length, 0)) / 4) + 700;
  await assertPlanLimit(client, workspaceId, "ai_tokens_per_month", "ai_tokens", estimatedTokens);

  const model = agent.model_name || process.env.NEON_AI_MODEL || "gpt-5-mini";
  const temperature = typeof agent.temperature === "number" && Number.isFinite(agent.temperature) ? Math.max(0, Math.min(2, agent.temperature)) : 0.4;
  const maxTokens = typeof agent.max_output_tokens === "number" && Number.isInteger(agent.max_output_tokens) ? Math.max(128, Math.min(16000, agent.max_output_tokens)) : 700;
  const initialTimeout = deadlineAt === undefined ? 25000 : Math.min(25000, deadlineAt - Date.now());
  if (initialTimeout <= 0) throw new AgentRuntimeError("The orchestration inference budget was exhausted.", true, "AI_ORCHESTRATION_BUDGET_EXHAUSTED");
  const response = await fetch(base.replace(/\/+$/, "") + "/v1/chat/completions", {
    method: "POST",
    headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
    cache: "no-store",
    signal: AbortSignal.timeout(initialTimeout),
    body: JSON.stringify({
      model,
      messages: [
        { role: "system", content: systemInstructions },
        ...conversationMessages,
      ],
      ...(tools.length ? { tools, tool_choice: "auto", parallel_tool_calls: false } : {}),
      temperature,
      max_tokens: maxTokens,
    }),
  });
  if (!response.ok) {
    const retryable = response.status === 429 || response.status >= 500;
    throw new AgentRuntimeError("AI inference request failed.", retryable, "AI_GATEWAY_" + response.status);
  }
  const data = await response.json() as GatewayReply;
  await recordUsage(client, workspaceId, agentId, "ai_requests", 1, "request");
  if (data.usage?.total_tokens) {
    await recordUsage(client, workspaceId, agentId, "ai_tokens", data.usage.total_tokens, "token");
  }
  await recordProviderUsage(client, workspaceId, {
    provider: "neon_ai_gateway",
    service: "llm",
    metricKey: "inference_requests",
    quantity: 1,
    unit: "request",
    idempotencyKey: (inboundMessageId || randomUUID()) + ":inference:initial",
    agentId,
    model,
    inputTokens: data.usage?.prompt_tokens ?? null,
    outputTokens: data.usage?.completion_tokens ?? null,
    metadata: { channel_context: conversationId ? "conversation" : "direct" },
  });
  if (data.usage?.total_tokens) {
    await recordProviderUsage(client, workspaceId, {
      provider: "neon_ai_gateway",
      service: "llm",
      metricKey: "total_tokens",
      quantity: data.usage.total_tokens,
      unit: "token",
      idempotencyKey: (inboundMessageId || randomUUID()) + ":tokens:initial",
      agentId,
      model,
      inputTokens: data.usage?.prompt_tokens ?? null,
      outputTokens: data.usage?.completion_tokens ?? null,
    });
  }

  const assistant = data.choices?.[0]?.message;
  const toolCalls = Array.isArray(assistant?.tool_calls) ? assistant!.tool_calls!.slice(0, 3) : [];
  if (toolCalls.length) {
    // Reserve quota for the result-generation round trip before any business action is executed.
    await assertPlanLimit(client, workspaceId, "ai_requests_per_month", "ai_requests", 1);
    await assertPlanLimit(client, workspaceId, "ai_tokens_per_month", "ai_tokens", estimatedTokens);
    const actor = await client.query("select current_setting('app.user_id',true)::uuid as user_id");
    const actorId = actor.rows[0]?.user_id ?? null;
    const queued: string[] = [];
    const toolResults: Array<{ role: "tool"; tool_call_id: string; content: string }> = [];
    const automaticKeys = new Set(["crm.contact.update", "crm.deal.create", "appointments.book", "tasks.create", "conversations.handoff"]);

    for (let index = 0; index < toolCalls.length; index += 1) {
      const call = toolCalls[index];
      const callId = call.id || "tool_" + index;
      const toolKey = call.function?.name ? AGENT_TOOL_FUNCTION_KEYS[call.function.name] : undefined;
      if (!toolKey || !enabledKeys.includes(toolKey)) {
        toolResults.push({ role: "tool", tool_call_id: callId, content: JSON.stringify({ status: "not_available", message: "This tool is not enabled for this employee." }) });
        continue;
      }

      let rawInput: unknown;
      try { rawInput = JSON.parse(call.function?.arguments || "{}"); }
      catch {
        toolResults.push({ role: "tool", tool_call_id: callId, content: JSON.stringify({ status: "invalid", message: "The tool arguments were not valid JSON." }) });
        continue;
      }

      let validated: ReturnType<typeof validateSandboxInput>;
      try { validated = validateSandboxInput(toolKey, rawInput); }
      catch (error) {
        toolResults.push({ role: "tool", tool_call_id: callId, content: JSON.stringify({ status: "invalid", message: error instanceof Error ? error.message : "Invalid tool input." }) });
        continue;
      }

      const requestIdentity = inboundMessageId
        ? inboundMessageId + ":" + index
        : randomUUID() + ":" + index;
      const requestKey = "aiw_" + createHash("sha256").update(requestIdentity).digest("hex");
      const inputHash = hashAgentToolInput(validated.input);
      const requestedMode = toolSettings.get(toolKey)?.execution_mode === "automatic" ? "automatic" : "approval_required";

      if (requestedMode === "automatic" && automaticKeys.has(toolKey) && actorId && inboundMessageId) {
        await client.query("select pg_advisory_xact_lock(hashtext($1),hashtext($2))", [workspaceId, requestKey]);
        await client.query("savepoint aiw_auto_tool_action");
        try {
          const adapters = createDatabaseAgentToolAdapters(client, workspaceId, agentId, String(actorId));
          const execution = await dispatchAgentTool(toolKey, validated.input, {
            workspaceId,
            agentId,
            enabledTools: enabledKeys as any,
            mode: "automatic",
          }, adapters);
          await client.query("release savepoint aiw_auto_tool_action");
          if (execution.mode === "automatic" && execution.status === "executed") {
            toolResults.push({ role: "tool", tool_call_id: callId, content: JSON.stringify({ status: execution.result.status, tool_key: toolKey, result: execution.result.data ?? null, error: execution.result.error ?? null }) });
            continue;
          }
          toolResults.push({ role: "tool", tool_call_id: callId, content: JSON.stringify({ status: "approval_required", reason: "reason" in execution ? execution.reason : "policy_blocked" }) });
          queued.push(toolKey);
          continue;
        } catch (error) {
          await client.query("rollback to savepoint aiw_auto_tool_action");
          await client.query("release savepoint aiw_auto_tool_action");
          toolResults.push({ role: "tool", tool_call_id: callId, content: JSON.stringify({ status: "failed", message: "The action failed safely and was rolled back. Do not expose internal error details; offer a human handoff." }) });
          continue;
        }
      }

      const inserted = await client.query(`
        insert into public.agent_tool_approvals
          (workspace_id,agent_id,tool_key,input_hash,input_payload,request_key,requested_by,expires_at)
         values ($1,$2,$3,$4,$5::jsonb,$6,$7,now()+interval '15 minutes')
         on conflict (workspace_id,agent_id,request_key) do nothing
         returning id,status`,
        [workspaceId, agentId, validated.key, inputHash, JSON.stringify(validated.input), requestKey, actorId],
      );
      if (inserted.rows[0]) {
        queued.push(validated.key);
        toolResults.push({ role: "tool", tool_call_id: callId, content: JSON.stringify({ status: "pending_approval", tool_key: validated.key, message: "The action is awaiting workspace owner/admin approval and has not been executed." }) });
      } else {
        const existing = await client.query(
          "select id,status,input_hash from public.agent_tool_approvals where workspace_id=$1 and agent_id=$2 and request_key=$3",
          [workspaceId, agentId, requestKey],
        );
        if (existing.rows[0]?.input_hash === inputHash &&
            ["pending", "approved"].includes(existing.rows[0]?.status)) {
          queued.push(validated.key);
          toolResults.push({ role: "tool", tool_call_id: callId, content: JSON.stringify({ status: existing.rows[0].status === "approved" ? "approved_not_executed" : "pending_approval", tool_key: validated.key, message: "The action has not been executed in this conversation turn." }) });
        } else {
          toolResults.push({ role: "tool", tool_call_id: callId, content: JSON.stringify({ status: "not_created", message: "The action request could not be safely created." }) });
        }
      }
    }

    const distinct = [...new Set(queued)];
    let finalReply = typeof assistant?.content === "string" ? assistant.content.trim() : "";
    if (toolResults.length) {
      try {
        const followupTimeout = deadlineAt === undefined ? 25000 : Math.min(25000, deadlineAt - Date.now());
        if (followupTimeout <= 0) throw new AgentRuntimeError("The orchestration inference budget was exhausted.", true, "AI_ORCHESTRATION_BUDGET_EXHAUSTED");
        const followup = await fetch(base.replace(/\/+$/, "") + "/v1/chat/completions", {
          method: "POST",
          headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
          cache: "no-store",
          signal: AbortSignal.timeout(followupTimeout),
          body: JSON.stringify({
            model,
            messages: [
              { role: "system", content: [systemInstructions, "You have received the actual results of employee tool calls. Report an action as completed only when its tool result status is succeeded. A pending_approval or approved_not_executed result is NOT completed. If a tool failed, explain that it was not completed and offer a safe next step."].filter(Boolean).join("\n\n") },
              ...conversationMessages,
              { role: "assistant", content: assistant?.content ?? null, tool_calls: toolCalls.map((call, index) => ({ id: call.id || "tool_" + index, type: "function", function: call.function })) },
              ...toolResults,
            ],
            temperature,
            max_tokens: maxTokens,
          }),
        });
        if (followup.ok) {
          const finalData = await followup.json() as GatewayReply;
          const generatedReply = finalData.choices?.[0]?.message?.content;
          if (typeof generatedReply === "string" && generatedReply.trim()) finalReply = generatedReply.trim();
          await recordUsage(client, workspaceId, agentId, "ai_requests", 1, "request");
          if (finalData.usage?.total_tokens) await recordUsage(client, workspaceId, agentId, "ai_tokens", finalData.usage.total_tokens, "token");
          await recordProviderUsage(client, workspaceId, {
            provider: "neon_ai_gateway",
            service: "llm",
            metricKey: "inference_requests",
            quantity: 1,
            unit: "request",
            idempotencyKey: (inboundMessageId || randomUUID()) + ":inference:followup",
            agentId,
            model,
            inputTokens: finalData.usage?.prompt_tokens ?? null,
            outputTokens: finalData.usage?.completion_tokens ?? null,
            metadata: { channel_context: conversationId ? "conversation" : "direct", phase: "tool_followup" },
          });
          if (finalData.usage?.total_tokens) {
            await recordProviderUsage(client, workspaceId, {
              provider: "neon_ai_gateway",
              service: "llm",
              metricKey: "total_tokens",
              quantity: finalData.usage.total_tokens,
              unit: "token",
              idempotencyKey: (inboundMessageId || randomUUID()) + ":tokens:followup",
              agentId,
              model,
              inputTokens: finalData.usage?.prompt_tokens ?? null,
              outputTokens: finalData.usage?.completion_tokens ?? null,
            });
          }
        }
      } catch {
        // Preserve the safe deterministic fallback below if the follow-up generation is unavailable.
      }
    }
    if (distinct.length) {
      const labels = distinct.join(", ");
      return [finalReply, `The following action(s) are awaiting workspace owner/admin approval and have not been executed: ${labels}.`].filter(Boolean).join("\n\n");
    }
    return finalReply || "I couldn't safely complete that action. Please check the details and try again.";
  }

  return typeof assistant?.content === "string" ? assistant.content.trim() : "";
}
