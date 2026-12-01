import { createHash, randomUUID } from "node:crypto";
import { assertPlanLimit, recordUsage } from "./usage.ts";
import { getAgentContext } from "./agent-context.ts";
import { getAgentFunctionTools, AGENT_TOOL_FUNCTION_KEYS } from "./agent-tool-schemas.ts";
import { hashAgentToolInput } from "./agent-tool-adapters.ts";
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
  usage?: { total_tokens?: number };
};

export async function makeReply(
  client: any,
  workspaceId: string,
  agentId: string,
  message: string,
  inboundMessageId?: string,
  conversationId?: string,
  contactId?: string,
): Promise<string> {
  const agent = await getAgentContext(client, workspaceId, agentId, message);
  if (!agent) {
    throw new AgentRuntimeError("AI employee is unavailable in this workspace.", false, "AI_EMPLOYEE_NOT_FOUND");
  }
  const token = process.env.NEON_AI_GATEWAY_TOKEN;
  const base = process.env.NEON_AI_GATEWAY_BASE_URL;
  if (!token || !base) throw new AgentRuntimeError("AI gateway is not configured.", false, "AI_GATEWAY_NOT_CONFIGURED");

  const configured = await client.query(
    "select tool_key from public.agent_tools where workspace_id=$1 and agent_id=$2 and enabled=true",
    [workspaceId, agentId],
  );
  const enabledKeys = configured.rows.map((row: { tool_key: string }) => row.tool_key);
  const tools = getAgentFunctionTools(enabledKeys);
  const toolInstructions = tools.length
    ? "\n\nYou may propose business actions using the available functions. A function call creates a pending approval request; it does not execute the action. Never claim an action is completed until the platform returns a confirmed execution result. Tell the customer in their language that owner/admin review is required."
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
  const response = await fetch(base.replace(/\/+$/, "") + "/v1/chat/completions", {
    method: "POST",
    headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
    cache: "no-store",
    signal: AbortSignal.timeout(25000),
    body: JSON.stringify({
      model,
      messages: [
        { role: "system", content: [agent.system, toolInstructions, conversationContext, customerContext].filter(Boolean).join("\n\n") },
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

  const assistant = data.choices?.[0]?.message;
  const toolCalls = Array.isArray(assistant?.tool_calls) ? assistant!.tool_calls!.slice(0, 3) : [];
  if (toolCalls.length) {
    const actor = await client.query("select current_setting('app.user_id',true)::uuid as user_id");
    const actorId = actor.rows[0]?.user_id ?? null;
    const queued: string[] = [];

    for (let index = 0; index < toolCalls.length; index += 1) {
      const call = toolCalls[index];
      const toolKey = call.function?.name ? AGENT_TOOL_FUNCTION_KEYS[call.function.name] : undefined;
      if (!toolKey || !enabledKeys.includes(toolKey)) continue;

      let rawInput: unknown;
      try { rawInput = JSON.parse(call.function?.arguments || "{}"); }
      catch { continue; }

      let validated: ReturnType<typeof validateSandboxInput>;
      try { validated = validateSandboxInput(toolKey, rawInput); }
      catch { continue; }

      const requestIdentity = inboundMessageId
        ? inboundMessageId + ":" + index
        : randomUUID() + ":" + index;
      const requestKey = "aiw_" + createHash("sha256").update(requestIdentity).digest("hex");
      const inputHash = hashAgentToolInput(validated.input);
      const inserted = await client.query(
        `insert into public.agent_tool_approvals
          (workspace_id,agent_id,tool_key,input_hash,input_payload,request_key,requested_by,expires_at)
         values ($1,$2,$3,$4,$5::jsonb,$6,$7,now()+interval '15 minutes')
         on conflict (workspace_id,agent_id,request_key) do nothing
         returning id,status`,
        [workspaceId, agentId, validated.key, inputHash, JSON.stringify(validated.input), requestKey, actorId],
      );
      if (inserted.rows[0]) {
        queued.push(validated.key);
      } else {
        const existing = await client.query(
          "select id,status,input_hash from public.agent_tool_approvals where workspace_id=$1 and agent_id=$2 and request_key=$3",
          [workspaceId, agentId, requestKey],
        );
        if (existing.rows[0]?.input_hash === inputHash &&
            ["pending", "approved"].includes(existing.rows[0]?.status)) {
          queued.push(validated.key);
        }
      }
    }

    const reply = typeof assistant?.content === "string" ? assistant.content.trim() : "";
    if (queued.length) {
      const distinct = [...new Set(queued)];
      const labels = distinct.join(", ");
      return [reply, `I've sent the requested action for workspace owner/admin approval: ${labels}. No change is made until it is approved.`].filter(Boolean).join("\n\n");
    }
    return reply || "I couldn't safely prepare that action. Please check the details and try again.";
  }

  return typeof assistant?.content === "string" ? assistant.content.trim() : "";
}
