import { pool } from "@/lib/db";
import { assertPlanFeature, assertPlanLimit, recordUsage } from "@/lib/usage";
import { executeWorkflowSteps } from "@/lib/workflow-executor";

export const runtime = "nodejs";
export const maxDuration = 60;
export const dynamic = "force-dynamic";

type DueWorkflow = {
  id: string;
  workspace_id: string;
  name: string;
  definition: { steps?: unknown[] } | null;
  schedule_frequency: "hourly" | "daily" | "weekly";
};

function nextInterval(frequency: DueWorkflow["schedule_frequency"]) {
  if (frequency === "hourly") return "1 hour";
  if (frequency === "daily") return "1 day";
  return "7 days";
}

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
      await client.query(
        "select set_config('app.workspace_id',$1,true)",
        [workspaceId],
      );

      const run = await client.query(
        "insert into public.workflow_runs(workspace_id,workflow_id,status,input,started_at) values($1,$2,'running',$3::jsonb,now()) returning id",
        [workspaceId, workflow.id, JSON.stringify({ trigger: "schedule", scheduled_workflow: true })],
      );
      await client.query("SAVEPOINT scheduled_workflow_actions");
      try {
        await assertPlanFeature(client, workspaceId, "basic_automation");
        await assertPlanLimit(client, workspaceId, "workflow_runs_per_month", "workflow_runs", 1);
        const steps = Array.isArray(workflow.definition?.steps) ? workflow.definition.steps : [];
        const output = await executeWorkflowSteps(client, workspaceId, steps);
        await recordUsage(client, workspaceId, null, "workflow_runs", 1, "scheduled_run");
        await client.query("RELEASE SAVEPOINT scheduled_workflow_actions");
        await client.query(
          "update public.workflow_runs set status='completed',output=$3::jsonb,finished_at=now() where workspace_id=$1 and id=$2",
          [workspaceId, run.rows[0].id, JSON.stringify(output)],
        );
        await client.query(
          `update public.workflows
              set last_run_at=clock_timestamp(),
                  next_run_at=clock_timestamp()+interval '${nextInterval(workflow.schedule_frequency)}',
                  updated_at=clock_timestamp()
            where workspace_id=$1 and id=$2`,
          [workspaceId, workflow.id],
        );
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
                  next_run_at=clock_timestamp()+interval '${nextInterval(workflow.schedule_frequency)}',
                  updated_at=clock_timestamp()
            where workspace_id=$1 and id=$2`,
          [workspaceId, workflow.id],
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
