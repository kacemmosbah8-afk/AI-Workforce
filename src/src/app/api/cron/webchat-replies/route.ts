import { pool } from "@/lib/db";
import { makeReply } from "@/lib/agent-runtime";
import { resolveWorkspaceAgent } from "@/lib/agent-router";

export const runtime = "nodejs";
export const maxDuration = 60;
export const dynamic = "force-dynamic";

type DueReply = {
  queue_id:string;workspace_id:string;message_id:string;agent_id:string;
  conversation_id:string;contact_id:string;message_content:string;actor_user_id:string|null;
};

export async function GET(request:Request) {
  const secret=process.env.CRON_SECRET;
  if(!secret||request.headers.get("authorization")!=="Bearer "+secret) {
    return Response.json({error:"Unauthorized"},{status:401,headers:{"Cache-Control":"no-store"}});
  }
  const claimed=await pool.query("select * from public.claim_due_webchat_replies($1)",[2]);
  const summary={claimed:claimed.rows.length,completed:0,retried:0,dead:0,skipped:0};
  for(const item of claimed.rows as DueReply[]) {
    const client=await pool.connect();
    try {
      if(!item.actor_user_id||!item.message_content) {
        const failed=await pool.query("select public.fail_webchat_reply($1,$2) as status",[item.queue_id,"missing_workspace_actor_or_message"]);
        if(failed.rows[0]?.status==="dead")summary.dead+=1;else summary.retried+=1;
        continue;
      }
      await client.query("BEGIN");
      await client.query(
        "select set_config('app.user_id',$1,true),set_config('app.workspace_id',$2,true)",
        [item.actor_user_id,item.workspace_id],
      );
      const state=await client.query(
        `select co.status,a.status as agent_status
           from public.conversations co
           join public.agents a on a.workspace_id=co.workspace_id and a.id=$3 and a.deleted_at is null
          where co.workspace_id=$1 and co.id=$2
          for update of co`,
        [item.workspace_id,item.conversation_id,item.agent_id],
      );
      if(!state.rows[0]||state.rows[0].status!=="open"||state.rows[0].agent_status!=="active") {
        await client.query(
          "update public.webchat_reply_queue set status='completed',locked_until=null,last_error='conversation_not_eligible',updated_at=now() where workspace_id=$1 and id=$2",
          [item.workspace_id,item.queue_id],
        );
        await client.query("COMMIT");
        summary.skipped+=1;
        continue;
      }
      const selectedAgentId=await resolveWorkspaceAgent(client,item.workspace_id,item.agent_id,item.message_content);
      const reply=await makeReply(client,item.workspace_id,selectedAgentId,item.message_content,item.message_id,item.conversation_id,item.contact_id);
      if(reply) {
        await client.query(
          "insert into public.messages(workspace_id,conversation_id,direction,sender_type,content,status) values($1,$2,'outbound','agent',$3,'sent')",
          [item.workspace_id,item.conversation_id,reply],
        );
        await client.query(
          "update public.conversations set last_message_at=now(),updated_at=now() where workspace_id=$1 and id=$2",
          [item.workspace_id,item.conversation_id],
        );
      }
      await client.query(
        "update public.webchat_reply_queue set status='completed',locked_until=null,last_error=null,updated_at=now() where workspace_id=$1 and id=$2",
        [item.workspace_id,item.queue_id],
      );
      await client.query("COMMIT");
      summary.completed+=1;
    } catch {
      await client.query("ROLLBACK").catch(()=>undefined);
      const failed=await pool.query("select public.fail_webchat_reply($1,$2) as status",[item.queue_id,"AI_REPLY_FAILED"]).catch(()=>({rows:[]}));
      if(failed.rows[0]?.status==="dead")summary.dead+=1;else summary.retried+=1;
    } finally {
      client.release();
    }
  }
  return Response.json({ok:true,...summary},{headers:{"Cache-Control":"no-store"}});
}
