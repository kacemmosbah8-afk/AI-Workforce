import { createHash, randomUUID } from "node:crypto";
import { pool } from "@/lib/db";
import { makeOrchestratedReply } from "@/lib/agent-orchestration-runtime";
import type { DelegationPlan } from "@/lib/agent-orchestration";
import { dispatchWhatsAppOutbox } from "@/lib/whatsapp-outbox";

export const runtime = "nodejs";
export const maxDuration = 60;
export const dynamic = "force-dynamic";

type ClaimedJob = {
  job_id: string;
  workspace_id: string;
  supervisor_agent_id: string;
  conversation_id: string | null;
  inbound_message_id: string;
  message_hash: string;
  plan: Record<string, unknown>;
  lease_token: string;
  attempt_count: number;
  cancel_requested: boolean;
  actor_user_id: string | null;
};

const headers = { "Cache-Control": "no-store" };

export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || request.headers.get("authorization") !== "Bearer " + secret) {
    return Response.json({ error: "Unauthorized" }, { status: 401, headers });
  }

  const workerId = randomUUID();
  const claimClient = await pool.connect();
  let jobs: ClaimedJob[];
  try {
    const claimed = await claimClient.query<ClaimedJob>(
      "select * from public.claim_agent_orchestration_jobs($1::uuid,$2,$3)",
      [workerId, 2, 60],
    );
    jobs = claimed.rows;
  } catch {
    claimClient.release();
    return Response.json({ error: "Could not claim orchestration jobs." }, { status: 500, headers });
  }
  claimClient.release();

  const summary = { claimed: jobs.length, completed: 0, partial: 0, retried: 0, failed: 0, cancelled: 0, skipped: 0 };
  for (const job of jobs) {
    const client = await pool.connect();
    try {
      if (!job.actor_user_id) {
        await pool.query(
          "select public.finish_agent_orchestration_job($1::uuid,$2::uuid,'failed','[]'::jsonb,'NO_ACTIVE_WORKSPACE_MEMBER')",
          [job.job_id, job.lease_token],
        );
        summary.failed += 1;
        continue;
      }

      await client.query(
        "select set_config('app.workspace_id',$1,false),set_config('app.user_id',$2,false)",
        [job.workspace_id, job.actor_user_id],
      );

      const heartbeat = await client.query(
        "select public.heartbeat_agent_orchestration_job($1::uuid,$2::uuid,60) as status",
        [job.job_id, job.lease_token],
      );
      if (heartbeat.rows[0]?.status === "lease_lost") {
        summary.skipped += 1;
        continue;
      }
      if (heartbeat.rows[0]?.status === "cancel_requested" || job.cancel_requested) {
        const cancelled = await client.query(
          "select public.finish_agent_orchestration_job($1::uuid,$2::uuid,'cancelled','[]'::jsonb,NULL) as status",
          [job.job_id, job.lease_token],
        );
        if (cancelled.rows[0]?.status === "cancelled") summary.cancelled += 1;
        else summary.skipped += 1;
        continue;
      }

      const inbound = await client.query(
        `select m.id,m.conversation_id,c.contact_id,m.content
           from public.messages m
           join public.conversations c on c.workspace_id=m.workspace_id and c.id=m.conversation_id
          where m.workspace_id=$1 and m.id::text=$2 and m.direction='inbound'
          limit 1`,
        [job.workspace_id, job.inbound_message_id],
      );
      const message = inbound.rows[0];
      if (!message || !message.content || createHash("sha256").update(String(message.content)).digest("hex") !== job.message_hash) {
        await client.query(
          "select public.finish_agent_orchestration_job($1::uuid,$2::uuid,'failed','[]'::jsonb,'INBOUND_MESSAGE_MISMATCH')",
          [job.job_id, job.lease_token],
        );
        summary.failed += 1;
        continue;
      }
      if (job.conversation_id && message.conversation_id !== job.conversation_id) {
        await client.query(
          "select public.finish_agent_orchestration_job($1::uuid,$2::uuid,'failed','[]'::jsonb,'CONVERSATION_MISMATCH')",
          [job.job_id, job.lease_token],
        );
        summary.failed += 1;
        continue;
      }

      // Keep the runtime's advisory transaction locks, SAVEPOINT-based rollback,
      // business writes, job completion and outbound enqueue in one atomic unit.
      await client.query("BEGIN");
      const reply = await makeOrchestratedReply(
        client,
        job.workspace_id,
        job.supervisor_agent_id,
        String(message.content),
        String(message.id),
        String(message.conversation_id),
        String(message.contact_id),
        job.plan as DelegationPlan,
      );

      const result = await client.query(
        "select public.finish_agent_orchestration_job($1::uuid,$2::uuid,'completed','[]'::jsonb,NULL) as status",
        [job.job_id, job.lease_token],
      );
      if (result.rows[0]?.status !== "completed") {
        await client.query("ROLLBACK");
        summary.skipped += 1;
        continue;
      }
      let outboundMessageId: string | null = null;
      if (reply && reply.trim()) {
        const outbound = await client.query(
          "insert into public.messages(workspace_id,conversation_id,direction,sender_type,content,status) values($1,$2,'outbound','agent',$3,'queued') returning id",
          [job.workspace_id, message.conversation_id, reply],
        );
        outboundMessageId = String(outbound.rows[0]?.id || "");
        await client.query(
          "insert into public.whatsapp_outbox(workspace_id,message_id,status) values($1,$2,'queued') on conflict(workspace_id,message_id) do nothing",
          [job.workspace_id, outboundMessageId],
        );
        await client.query(
          "update public.conversations set last_message_at=now(),updated_at=now() where workspace_id=$1 and id=$2",
          [job.workspace_id, message.conversation_id],
        );
      }
      await client.query("COMMIT");
      if (outboundMessageId) {
        await dispatchWhatsAppOutbox(1, outboundMessageId).catch(() => undefined);
      }
      summary.completed += 1;
    } catch {
      await client.query("ROLLBACK").catch(() => undefined);
      const delay = Math.min(900, 15 * 2 ** Math.min(Number(job.attempt_count || 1) - 1, 6));
      if (Number(job.attempt_count) >= 3) {
        await client.query(
          "select public.finish_agent_orchestration_job($1::uuid,$2::uuid,'failed','[]'::jsonb,'WORKER_EXECUTION_FAILED')",
          [job.job_id, job.lease_token],
        ).catch(() => undefined);
        summary.failed += 1;
      } else {
        await client.query(
          `update public.agent_orchestration_jobs
              set status='queued',lease_token=null,lease_expires_at=null,
                  available_at=clock_timestamp()+($3::int * interval '1 second'),
                  error_code='WORKER_EXECUTION_FAILED',updated_at=clock_timestamp()
            where workspace_id=$1 and id=$2 and lease_token=$4::uuid
              and status='leased'`,
          [job.workspace_id, job.job_id, delay, job.lease_token],
        ).then(() => { summary.retried += 1; }).catch(() => { summary.skipped += 1; });
      }
    } finally {
      await client.query("select set_config('app.workspace_id','',false),set_config('app.user_id','',false)").catch(() => undefined);
      client.release();
    }
  }

  return Response.json({ ok: true, ...summary }, { headers });
}
