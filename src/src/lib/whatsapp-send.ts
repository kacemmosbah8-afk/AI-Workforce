import { unseal } from "./crypto.ts";
import { assertPlanLimit, PlanLimitError, recordUsage } from "./usage.ts";

type WhatsAppSendResult =
  | { ok: true; retryable: false; id: string; error_code: null; plan_limit_reached: false }
  | { ok: false; retryable: boolean; ambiguous?: boolean; id: null; error_code: number | null; plan_limit_reached?: boolean }
  | null;

export async function sendText(client: any, workspaceId: string, conversationId: string, text: string): Promise<WhatsAppSendResult> {
  const result = await client.query(
    `select co.agent_id,ca.external_account_id,ct.phone,
            cc.encrypted_access_token,cc.iv,cc.auth_tag
       from public.conversations co
       join public.contacts ct on ct.workspace_id=co.workspace_id and ct.id=co.contact_id
       join public.channel_accounts ca
         on ca.workspace_id=co.workspace_id and ca.id=co.channel_account_id
        and ca.status='connected' and ca.channel='whatsapp'
       join public.channel_credentials cc
         on cc.workspace_id=ca.workspace_id and cc.channel_account_id=ca.id
      where co.workspace_id=$1 and co.id=$2
      limit 1`,
    [workspaceId, conversationId],
  );
  const account = result.rows[0];
  if (!account?.phone) return null;

  await client.query("BEGIN");
  try {
    try {
      await assertPlanLimit(client, workspaceId, "whatsapp_messages_per_month", "whatsapp_messages", 1);
    } catch (error) {
      if (error instanceof PlanLimitError) {
        await client.query("ROLLBACK");
        return { ok: false, retryable: false, id: null, error_code: null, plan_limit_reached: true };
      }
      throw error;
    }

    const token = unseal(account.encrypted_access_token, account.iv, account.auth_tag);
    const version = process.env.META_GRAPH_API_VERSION || "v27.0";
    const response = await fetch(
      "https://graph.facebook.com/" + version + "/" + account.external_account_id + "/messages",
      {
        method: "POST",
        headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
        body: JSON.stringify({
          messaging_product: "whatsapp",
          recipient_type: "individual",
          to: account.phone,
          type: "text",
          text: { body: text },
        }),
        cache: "no-store",
        signal: AbortSignal.timeout(20000),
      },
    );
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      await client.query("ROLLBACK");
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

    // Keep the quota lock and usage write in the same transaction. Concurrent
    // workers cannot pass the plan check together and exceed the monthly limit.
    await recordUsage(client, workspaceId, account.agent_id, "whatsapp_messages", 1, "message");
    await client.query("COMMIT");

    const providerMessageId = data?.messages?.[0]?.id;
    if (typeof providerMessageId !== "string" || !providerMessageId.trim()) {
      // HTTP success without a provider message ID is ambiguous. Never mark it
      // sent or retry it automatically, because Meta may already have accepted it.
      return { ok: false, retryable: false, ambiguous: true, id: null, error_code: null, plan_limit_reached: false };
    }
    return { ok: true, retryable: false, id: providerMessageId, error_code: null, plan_limit_reached: false };
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  }
}
