import { pool } from "@/lib/db";
import { assertPlanFeature, assertPlanLimit, recordUsage } from "@/lib/usage";
import { executeWorkflowSteps } from "@/lib/workflow-executor";

export const runtime = "nodejs";
export const maxDuration = 60;
export const dynamic = "force-dynamic";

type DueEvent = { event_id: string; workspace_id: string };

export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || request.headers.get("authorization") !== "Bearer " + secret) {
    return Response.json({ error: "Unauthorized" }, { status: 401, headers: { "Cache-Control": "no-store" } });
  }

  const client = await pool.connect();
  let processed = 0;
  let completed = 0;
  let failed = 0;
  let skipped = 0;
  try {
    await client.query("BEGIN");
    const claimed = await client.query<DueEvent>(
      "select * from public.claim_due_workflow_events($1)",
      [20],
    );

    for (const item of claimed.rows) {
      const actor = await client.query(
        `select user_id::text as user_id from public.workspace_members
          where workspace_id=$1 and status='active'
          order by case role when 'owner' then 0 when 'admin' then 1 else 2 end, created_at
          limit 1`,
        [item.workspace_id],
      );
      if (!actor.rows[0]?.user_id) throw new Error("Event workflow workspace has no active member.");
      await client.query(
        "select set_config('app.workspace_id',$1,true),set_config('app.user_id',$2,true)",
        [item.workspace_id, actor.rows[0].user_id],
      );
      const eventResult = await client.query(
        "select id,event_type,payload,attempts from public.workflow_event_queue where workspace_id=$1 and id=$2 for update",
        [item.workspace_id, item.event_id],
      );
      const event = eventResult.rows[0];
      if (!event) continue;
      await client.query(
        "update public.workflow_event_queue set attempts=attempts+1,last_error=null where workspace_id=$1 and id=$2",
        [item.workspace_id, item.event_id],
      );

      const workflows = await client.query(
        `select id,definition from public.workflows
          where workspace_id=$1 and enabled=true and trigger_type='event' and event_type=$2
          order by created_at,id`,
        [item.workspace_id, event.event_type],
      );

      let eventFailed = false;
      const eventErrors: string[] = [];
      for (const workflow of workflows.rows) {
        const inserted = await client.query(
          `insert into public.workflow_runs(workspace_id,workflow_id,event_id,status,input,started_at)
           values($1,$2,$3,'running',$4::jsonb,now())
           on conflict (event_id,workflow_id) where event_id is not null do nothing
           returning id`,
          [item.workspace_id, workflow.id, item.event_id, JSON.stringify({
            trigger: "event",
            event_type: event.event_type,
            event_id: item.event_id,
            payload: event.payload,
          })],
        );
        let runId = inserted.rows[0]?.id as string | undefined;
        if (!runId) {
          const retry = await client.query(
            `update public.workflow_runs
                set status='running',error=null,output='[]'::jsonb,started_at=now(),finished_at=null
              where workspace_id=$1 and workflow_id=$2 and event_id=$3 and status='failed'
              returning id`,
            [item.workspace_id, workflow.id, item.event_id],
          );
          runId = retry.rows[0]?.id;
        }
        if (!runId) { skipped += 1; continue; }
        await client.query("SAVEPOINT event_workflow_actions");
        try {
          await assertPlanFeature(client, item.workspace_id, "basic_automation");
          await assertPlanLimit(client, item.workspace_id, "workflow_runs_per_month", "workflow_runs", 1);
          const steps = Array.isArray(workflow.definition?.steps) ? workflow.definition.steps : [];
          const output = await executeWorkflowSteps(client, item.workspace_id, steps, {
            trigger: "event",
            event_type: event.event_type,
            event_id: item.event_id,
            payload: event.payload || {},
          });
          await recordUsage(client, item.workspace_id, null, "workflow_runs", 1, "event_run");
          await client.query(
            "update public.workflow_runs set status='completed',output=$3::jsonb,finished_at=now() where workspace_id=$1 and id=$2",
            [item.workspace_id, runId, JSON.stringify(output)],
          );
          await client.query("RELEASE SAVEPOINT event_workflow_actions");
          completed += 1;
        } catch (error) {
          await client.query("ROLLBACK TO SAVEPOINT event_workflow_actions");
          await client.query("RELEASE SAVEPOINT event_workflow_actions");
          const message = String(error instanceof Error ? error.message : "Event workflow failed").slice(0, 1000);
          await client.query(
            "update public.workflow_runs set status='failed',error=$3,output='[]'::jsonb,finished_at=now() where workspace_id=$1 and id=$2",
            [item.workspace_id, runId, message],
          );
          failed += 1;
          eventFailed = true;
          eventErrors.push(message);
        }
      }

      const attempts = Number(event.attempts || 0) + 1;
      if (eventFailed && attempts < 12) {
        const delaySeconds = Math.min(3600, 15 * 2 ** Math.min(attempts - 1, 8));
        await client.query(
          `update public.workflow_event_queue
              set available_at=clock_timestamp()+($3::int * interval '1 second'),last_error=$4
            where workspace_id=$1 and id=$2`,
          [item.workspace_id, item.event_id, delaySeconds, eventErrors.join(" | ").slice(0, 1000)],
        );
      } else {
        await client.query(
          `update public.workflow_event_queue
              set processed_at=clock_timestamp(),last_error=$3
            where workspace_id=$1 and id=$2`,
          [item.workspace_id, item.event_id, eventFailed ? "Maximum workflow event attempts reached: " + eventErrors.join(" | ").slice(0, 850) : null],
        );
      }
      processed += 1;
    }

    await client.query("COMMIT");
    return Response.json(
      { ok: true, processed, completed, failed, skipped },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch {
    await client.query("ROLLBACK").catch(() => undefined);
    return Response.json({ error: "Event workflow worker failed." }, { status: 500, headers: { "Cache-Control": "no-store" } });
  } finally {
    client.release();
  }
}
