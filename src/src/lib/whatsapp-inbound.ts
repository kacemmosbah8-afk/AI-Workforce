import { pool } from "@/lib/db";
import { AgentRuntimeError, makeReply } from "@/lib/agent-runtime";
import { PlanLimitError } from "@/lib/usage";
import { sendText } from "@/lib/whatsapp-send";
import { storeInbound } from "@/lib/whatsapp-inbound-store";

export async function inbound(value: any, message: any) {
  if (!message?.from || typeof message?.text?.body !== "string" || !message.text.body.trim()) return;
  const account = (await pool.query(
    "select * from public.get_whatsapp_channel_context($1)",
    [value.metadata?.phone_number_id],
  )).rows[0];
  if (!account) return;

  const client = await pool.connect();
  try {
    await client.query("begin");
    await client.query(
      "select set_config('app.user_id',$1,true),set_config('app.workspace_id',$2,true)",
      [account.owner_user_id, account.workspace_id],
    );
    const { co: conversation, duplicate } = await storeInbound(client, account, value, message);
    if (duplicate || conversation.status === "handed_off") {
      await client.query("commit");
      return;
    }

    let answer: string;
    try {
      answer = await makeReply(
        client,
        account.workspace_id,
        account.agent_id,
        message.text.body,
        message.id,
        conversation.id,
        conversation.contact_id,
      );
    } catch (error) {
      const needsHuman = error instanceof PlanLimitError ||
        (error instanceof AgentRuntimeError && !error.retryable);
      if (!needsHuman) throw error;
      const reason = error instanceof PlanLimitError
        ? "AI usage allowance reached; human response required"
        : "AI runtime is not ready; human response required";
      await client.query(
        "update public.conversations set status='handed_off',updated_at=now() where workspace_id=$1 and id=$2",
        [account.workspace_id, conversation.id],
      );
      await client.query(
        "insert into public.handoffs(workspace_id,conversation_id,reason,status) values($1,$2,$3,'open')",
        [account.workspace_id, conversation.id, reason],
      );
      await client.query("commit");
      return;
    }
    if (typeof answer !== "string" || !answer.trim()) {
      throw new Error("AI Employee returned an empty response.");
    }

    const outbound = await client.query(
      `insert into public.messages
        (workspace_id,conversation_id,direction,sender_type,content,status)
       values ($1,$2,'outbound','agent',$3,'queued')
       returning id`,
      [account.workspace_id, conversation.id, answer],
    );
    const delivery = await sendText(client, account.workspace_id, conversation.id, answer);

    if (delivery?.retryable) {
      // Roll back the inbound message and proposed reply together so a provider retry
      // can safely re-run this event instead of being discarded as a duplicate.
      throw new Error("Temporary WhatsApp delivery failure.");
    }

    if (!delivery?.ok) {
      const reason = delivery?.plan_limit_reached
        ? "WhatsApp message allowance reached; human response required"
        : "WhatsApp delivery failed; human response required";
      await client.query(
        "update public.conversations set status='handed_off',updated_at=now() where workspace_id=$1 and id=$2",
        [account.workspace_id, conversation.id],
      );
      await client.query(
        "insert into public.handoffs(workspace_id,conversation_id,reason,status) values($1,$2,$3,'open')",
        [account.workspace_id, conversation.id, reason],
      );
    }

    await client.query(
      `update public.messages
          set status=$1,external_message_id=$2,
              metadata=metadata || jsonb_build_object('provider_error_code',$3)
        where workspace_id=$4 and id=$5`,
      [delivery?.ok ? "sent" : "failed", delivery?.id || null, delivery?.error_code || null, account.workspace_id, outbound.rows[0].id],
    );
    await client.query(
      "update public.conversations set last_message_at=now(),updated_at=now() where workspace_id=$1 and id=$2",
      [account.workspace_id, conversation.id],
    );
    await client.query("commit");
  } catch (error) {
    await client.query("rollback");
    throw error;
  } finally {
    client.release();
  }
}
