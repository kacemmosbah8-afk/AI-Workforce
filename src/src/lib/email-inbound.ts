import { createHash } from "node:crypto";
import { pool } from "@/lib/db";
import { planAgentDelegations } from "@/lib/agent-orchestration";

export async function ingestEmailMessage(toAddress: string, fromAddress: string, subject: string, body: string, providerId: string) {
  const to = toAddress.trim().toLowerCase();
  const from = fromAddress.trim().toLowerCase();
  const text = [subject.trim() ? "Subject: " + subject.trim() : "", body.trim()].filter(Boolean).join("\n\n").slice(0,12000);
  if (!/^\S+@\S+\.\S+$/.test(to) || !/^\S+@\S+\.\S+$/.test(from) ||
      !providerId || providerId.length > 255 || !text.trim()) return false;

  const context = (await pool.query(
    "select * from public.get_email_channel_context($1)",
    [to],
  )).rows[0];
  if (!context) return false;

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query(
      "select set_config('app.workspace_id',$1,true),set_config('app.user_id',$2,true)",
      [context.workspace_id,context.owner_user_id],
    );
    const contact = await client.query(
      `insert into public.contacts(workspace_id,channel,external_contact_id,email,name)
       values($1,'email',$2,$2,$3)
       on conflict(workspace_id,channel,external_contact_id)
       do update set email=excluded.email,name=coalesce(excluded.name,contacts.name)
       returning id`,
      [context.workspace_id,from,from.split("@")[0].slice(0,120)],
    );
    let conversation = await client.query(
      `select id,status from public.conversations
        where workspace_id=$1 and contact_id=$2 and agent_id=$3
          and channel_account_id=$4 and status in ('open','pending','handed_off')
        order by updated_at desc limit 1`,
      [context.workspace_id,contact.rows[0].id,context.agent_id,context.channel_account_id],
    );
    if (!conversation.rows[0]) {
      conversation = await client.query(
        `insert into public.conversations(workspace_id,agent_id,contact_id,channel_account_id)
         values($1,$2,$3,$4) returning id,status`,
        [context.workspace_id,context.agent_id,contact.rows[0].id,context.channel_account_id],
      );
    }
    if (conversation.rows[0].status === "handed_off") {
      await client.query("COMMIT");
      return false;
    }
    const inserted = await client.query(
      `insert into public.messages
        (workspace_id,conversation_id,external_message_id,direction,sender_type,content,status,metadata)
       values($1,$2,$3,'inbound','contact',$4,'received',$5::jsonb)
       on conflict(workspace_id,external_message_id) where external_message_id is not null
       do nothing returning id`,
      [context.workspace_id,conversation.rows[0].id,providerId,text,JSON.stringify({email_from:from,email_to:to})],
    );
    if (!inserted.rows[0]) {
      await client.query("COMMIT");
      return false;
    }
    const roster = await client.query(
      "select id,name,role,goal from public.agents where workspace_id=$1 and status='active' and deleted_at is null order by id asc limit 50",
      [context.workspace_id],
    );
    const plan = planAgentDelegations(text,roster.rows,context.agent_id,3);
    await client.query(
      `insert into public.agent_orchestration_jobs
        (workspace_id,supervisor_agent_id,conversation_id,inbound_message_id,message_hash,plan)
       values($1,$2,$3,$4,$5,$6::jsonb)
       on conflict(workspace_id,inbound_message_id) do nothing`,
      [context.workspace_id,context.agent_id,conversation.rows[0].id,String(inserted.rows[0].id),
        createHash("sha256").update(text).digest("hex"),JSON.stringify(plan)],
    );
    await client.query("COMMIT");
    return true;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    await client.query(
      "select set_config('app.workspace_id','',false),set_config('app.user_id','',false)",
    ).catch(() => undefined);
    client.release();
  }
}
