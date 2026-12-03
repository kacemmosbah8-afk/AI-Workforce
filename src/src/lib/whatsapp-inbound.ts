import { pool } from "@/lib/db";
import { AgentRuntimeError, makeReply } from "@/lib/agent-runtime";
import { resolveWorkspaceAgent } from "@/lib/agent-router";
import { PlanLimitError } from "@/lib/usage";
import { dispatchWhatsAppOutbox } from "@/lib/whatsapp-outbox";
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
      const selectedAgentId = await resolveWorkspaceAgent(client, account.workspace_id, account.agent_id, message.text.body);
      answer = await makeReply(
        client,
        account.workspace_id,
        selectedAgentId,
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
    await client.query(
      `insert into public.whatsapp_outbox(workspace_id,message_id,status)
       values($1,$2,'queued')
       on conflict(workspace_id,message_id) do nothing`,
      [account.workspace_id, outbound.rows[0].id],
    );
    await client.query(
      "update public.conversations set last_message_at=now(),updated_at=now() where workspace_id=$1 and id=$2",
      [account.workspace_id, conversation.id],
    );
    await client.query("commit");
    // Provider delivery happens only after the inbound conversation transaction commits.
    await dispatchWhatsAppOutbox(1, outbound.rows[0].id).catch(() => undefined);
  } catch (error) {
    await client.query("rollback");
    throw error;
  } finally {
    client.release();
  }
}
