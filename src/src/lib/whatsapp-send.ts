import { randomUUID } from "node:crypto";
import { unseal } from "./crypto.ts";
import { assertPlanLimit, PlanLimitError, recordUsage } from "./usage.ts";
import { recordProviderUsage } from "./provider-usage.ts";

export class ProviderAcceptedPersistenceError extends Error {
  readonly providerMessageId: string;
  constructor(providerMessageId: string) {
    super("Provider accepted the message but local usage persistence failed.");
    this.name = "ProviderAcceptedPersistenceError";
    this.providerMessageId = providerMessageId;
  }
}

type WhatsAppSendResult =
  | { ok: true; retryable: false; id: string; error_code: null; plan_limit_reached: false }
  | { ok: false; retryable: boolean; ambiguous?: boolean; id: null; error_code: number | null; plan_limit_reached?: boolean }
  | null;

export async function sendText(client: any, workspaceId: string, conversationId: string, text: string, usageEventKey?: string): Promise<WhatsAppSendResult> {
  const result = await client.query(
    `select co.agent_id,ca.channel,ca.display_name,ca.external_account_id,ct.phone,ct.email,ct.external_contact_id,
            cc.encrypted_access_token,cc.iv,cc.auth_tag
       from public.conversations co
       join public.contacts ct on ct.workspace_id=co.workspace_id and ct.id=co.contact_id
       join public.channel_accounts ca
         on ca.workspace_id=co.workspace_id and ca.id=co.channel_account_id
        and ca.status='connected' and ca.channel in ('whatsapp','instagram','email')
       left join public.channel_credentials cc
         on cc.workspace_id=ca.workspace_id and cc.channel_account_id=ca.id
      where co.workspace_id=$1 and co.id=$2
      limit 1`,
    [workspaceId, conversationId],
  );
  const account = result.rows[0];
  if (!account || !["whatsapp", "instagram", "email"].includes(account.channel)) return null;
  if (account.channel === "whatsapp" && !account.phone) return null;
  if (account.channel === "instagram" && !account.external_contact_id) return null;
  if (account.channel === "email" && (!account.email || !/^\S+@\S+\.\S+$/.test(account.external_account_id || ""))) return null;

  try {
    // One shared allowance caps aggregate outbound spend across all connected channels.
    await assertPlanLimit(client, workspaceId, "outbound_messages_per_month", "outbound_messages", 1);
  } catch (error) {
    if (error instanceof PlanLimitError) {
      return { ok: false, retryable: false, id: null, error_code: null, plan_limit_reached: true };
    }
    throw error;
  }

  let response: Response;
  let data: any;
  if (account.channel === "email") {
    const apiKey = process.env.RESEND_API_KEY?.trim();
    if (!apiKey) return { ok: false, retryable: false, id: null, error_code: null, plan_limit_reached: false };
    response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: "Bearer " + apiKey, "Content-Type": "application/json" },
      body: JSON.stringify({
        from: account.external_account_id,
        to: [account.email],
        subject: "Message from " + (account.display_name || "our team"),
        text,
        tags: [{
          name: "aiw_message_id",
          value: usageEventKey || randomUUID(),
        }],
      }),
      cache: "no-store",
      signal: AbortSignal.timeout(20000),
    });
    data = await response.json().catch(() => ({}));
  } else {
    if (!account.encrypted_access_token || !account.iv || !account.auth_tag) return null;
    const token = unseal(account.encrypted_access_token, account.iv, account.auth_tag);
    const version = process.env.META_GRAPH_API_VERSION || "v27.0";
    const payload = account.channel === "whatsapp"
      ? {
          messaging_product: "whatsapp",
          biz_opaque_callback_data: usageEventKey || randomUUID(),
          recipient_type: "individual",
          to: account.phone,
          type: "text",
          text: { body: text },
        }
      : {
          recipient: { id: account.external_contact_id },
          message: { text },
        };
    const graphHost = account.channel === "instagram" ? "https://graph.instagram.com" : "https://graph.facebook.com";
    response = await fetch(
      graphHost + "/" + version + "/" + account.external_account_id + "/messages",
      {
        method: "POST",
        headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
        body: JSON.stringify(payload),
        cache: "no-store",
        signal: AbortSignal.timeout(20000),
      },
    );
    data = await response.json().catch(() => ({}));
  }
  if (!response.ok) {
    const ambiguous = response.status >= 500;
    const retryable = response.status === 429 || (!ambiguous && data?.error?.is_transient === true);
    return {
      ok: false,
      retryable,
      ambiguous,
      id: null,
      error_code: typeof data?.error?.code === "number" ? data.error.code : null,
    };
  }

  const metric = account.channel === "whatsapp" ? "whatsapp_messages" :
    account.channel === "instagram" ? "instagram_messages" : "email_messages";
  const providerMessageId = account.channel === "email" ? data?.id :
    account.channel === "instagram" ? (data?.message_id || data?.messages?.[0]?.id) : data?.messages?.[0]?.id;
  try {
    await recordUsage(client, workspaceId, account.agent_id, metric, 1, "message");
    await recordUsage(client, workspaceId, account.agent_id, "outbound_messages", 1, "message");
    await recordProviderUsage(client, workspaceId, {
      provider: account.channel === "email" ? "resend" : "meta",
      service: account.channel,
      metricKey: "outbound_messages",
      quantity: 1,
      unit: "message",
      idempotencyKey: (usageEventKey || randomUUID()) + ":provider-accepted",
      agentId: account.agent_id,
      metadata: {
        channel: account.channel,
        ...(typeof providerMessageId === "string" ? { provider_message_id: providerMessageId } : {}),
      },
    });
  } catch (error) {
    if (typeof providerMessageId === "string" && providerMessageId.trim()) {
      throw new ProviderAcceptedPersistenceError(providerMessageId);
    }
    throw error;
  }
  if (typeof providerMessageId !== "string" || !providerMessageId.trim()) {
    return { ok: false, retryable: false, ambiguous: true, id: null, error_code: null, plan_limit_reached: false };
  }
  return { ok: true, retryable: false, id: providerMessageId, error_code: null, plan_limit_reached: false };
}
