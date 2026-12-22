import { createHash } from "node:crypto";
import { pool } from "@/lib/db";
import { makeOrchestratedReply } from "@/lib/agent-orchestration-runtime";
import { planAgentDelegations } from "@/lib/agent-orchestration";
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

    const inboundMessage = await client.query(
      "select id,content from public.messages where workspace_id=$1 and external_message_id=$2 and direction='inbound' limit 1",
      [account.workspace_id, message.id],
    );
    const persisted = inboundMessage.rows[0];
    if (!persisted?.id || typeof persisted.content !== "string") {
      throw new Error("Persisted inbound message is unavailable.");
    }
    const roster = await client.query(
      "select id,name,role,goal from public.agents where workspace_id=$1 and status='active' and deleted_at is null order by id asc limit 50",
      [account.workspace_id],
    );
    const plan = planAgentDelegations(message.text.body, roster.rows, account.agent_id, 3);
    await client.query(
      `insert into public.agent_orchestration_jobs
        (workspace_id,supervisor_agent_id,conversation_id,inbound_message_id,message_hash,plan)
       values($1,$2,$3,$4,$5,$6::jsonb)
       on conflict(workspace_id,inbound_message_id) do nothing`,
      [
        account.workspace_id,
        account.agent_id,
        conversation.id,
        String(persisted.id),
        createHash("sha256").update(String(persisted.content)).digest("hex"),
        JSON.stringify(plan),
      ],
    );
    await client.query("commit");
    return;


  } catch (error) {
    await client.query("rollback");
    throw error;
  } finally {
    client.release();
  }
}
