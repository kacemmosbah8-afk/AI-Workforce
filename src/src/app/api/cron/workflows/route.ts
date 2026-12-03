import { pool } from "@/lib/db";
import { assertPlanFeature, assertPlanLimit, recordUsage } from "@/lib/usage";
import { executeWorkflowSteps } from "@/lib/workflow-executor";

export const runtime = "nodejs";
export const maxDuration = 60;
export const dynamic = "force-dynamic";

type DueWorkflow = {
  workflow_id: string;
  workspace_id: string;
};

export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || request.headers.get("authorization") !== "Bearer " + secret) {
    return Response.json({ error: "Unauthorized" }, { status: 401, headers: { "Cache-Control": "no-store" } });
  }

  const client = await pool.connect();
  let processed = 0;
  let completed = 0;
  let failed = 0;
  try {
    await client.query("BEGIN");
    const claimed = await client.query<DueWorkflow>(
      "select * from public.claim_due_workflows($1)",
      [10],
    );

    for (const workflow of claimed.rows) {
      const workspaceId = workflow.workspace_id;
      const actor = await client.query(
        `select user_id::text as user_id from public.workspace_members
          where workspace_id=$1 and status='active'
          order by case role when 'owner' then 0 when 'admin' then 1 else 2 end, created_at
          limit 1`,
        [workspaceId],
      );
      if (!actor.rows[0]?.user_id) throw new Error("Scheduled workflow workspace has no active member.");
      await client.query(
        "select set_config('app.workspace_id',$1,true),set_config('app.user_id',$2,true)",
        [workspaceId, actor.rows[0].user_id],
      );
      const workflowRow = await client.query(
        "select id,definition,schedule_frequency,schedule_timezone,next_run_at from public.workflows where workspace_id=$1 and id=$2 for update",
        [workspaceId, workflow.workflow_id],
      );
      const definition = workflowRow.rows[0];
      if (!definition) throw new Error("Claimed workflow is no longer visible in its tenant.");

      const run = await client.query(
        "insert into public.workflow_runs(workspace_id,workflow_id,status,input,started_at) values($1,$2,'running',$3::jsonb,now()) returning id",
        [workspaceId, workflow.workflow_id, JSON.stringify({ trigger: "schedule", scheduled_workflow: true })],
      );
      await client.query("SAVEPOINT scheduled_workflow_actions");
      try {
        await assertPlanFeature(client, workspaceId, "basic_automation");
        await assertPlanLimit(client, workspaceId, "workflow_runs_per_month", "workflow_runs", 1);
        const steps = Array.isArray(definition.definition?.steps) ? definition.definition.steps : [];
        const output = await executeWorkflowSteps(client, workspaceId, steps, { trigger: "scheduled" });
        await recordUsage(client, workspaceId, null, "workflow_runs", 1, "scheduled_run");
        await client.query(
          "update public.workflow_runs set status='completed',output=$3::jsonb,finished_at=now() where workspace_id=$1 and id=$2",
          [workspaceId, run.rows[0].id, JSON.stringify(output)],
        );
        await client.query(
          `update public.workflows
              set last_run_at=clock_timestamp(),
                  next_run_at=public.next_workflow_run($3,$4,$5,clock_timestamp()),
                  updated_at=clock_timestamp()
            where workspace_id=$1 and id=$2`,
          [workspaceId, workflow.workflow_id, definition.schedule_frequency, definition.schedule_timezone, definition.next_run_at],
        );
        await client.query("RELEASE SAVEPOINT scheduled_workflow_actions");
        completed += 1;
      } catch (error) {
        await client.query("ROLLBACK TO SAVEPOINT scheduled_workflow_actions");
        await client.query("RELEASE SAVEPOINT scheduled_workflow_actions");
        const message = String(error instanceof Error ? error.message : "Scheduled workflow failed").slice(0, 1000);
        await client.query(
          "update public.workflow_runs set status='failed',error=$3,output='[]'::jsonb,finished_at=now() where workspace_id=$1 and id=$2",
          [workspaceId, run.rows[0].id, message],
        );
        await client.query(
          `update public.workflows
              set last_run_at=clock_timestamp(),
                  next_run_at=public.next_workflow_run($3,$4,$5,clock_timestamp()),
                  updated_at=clock_timestamp()
            where workspace_id=$1 and id=$2`,
          [workspaceId, workflow.workflow_id, definition.schedule_frequency, definition.schedule_timezone, definition.next_run_at],
        );
        failed += 1;
      }
      processed += 1;
    }

    await client.query("COMMIT");
    return Response.json(
      { ok: true, processed, completed, failed },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch {
    await client.query("ROLLBACK").catch(() => undefined);
    return Response.json({ error: "Scheduled workflow worker failed." }, { status: 500, headers: { "Cache-Control": "no-store" } });
  } finally {
    client.release();
  }
}
