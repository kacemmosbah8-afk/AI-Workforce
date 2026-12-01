import { tenant } from "@/lib/tenant";
import { assertPlanFeature, assertPlanLimit, PlanLimitError, recordUsage } from "@/lib/usage";

export const runtime = "nodejs";

export async function POST(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
  const headers = { "Cache-Control": "private, no-store" };
  if (!uuid.test(id)) return Response.json({ error: "Invalid workflow ID." }, { status: 400, headers });
  if (req.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json") {
    return Response.json({ error: "Content-Type must be application/json." }, { status: 415, headers });
  }
  const origin = req.headers.get("origin");
  if (origin) {
    try {
      if (new URL(origin).origin !== new URL(req.url).origin) return Response.json({ error: "Cross-origin requests are not allowed." }, { status: 403, headers });
    } catch {
      return Response.json({ error: "Invalid request origin." }, { status: 403, headers });
    }
  } else if (req.headers.get("sec-fetch-site") === "cross-site") {
    return Response.json({ error: "Cross-origin requests are not allowed." }, { status: 403, headers });
  }
  let input: any = {};
  try {
    const raw = await req.text();
    if (new TextEncoder().encode(raw).byteLength > 16000) return Response.json({ error: "Request is too large." }, { status: 413, headers });
    input = JSON.parse(raw);
    if (!input || typeof input !== "object" || Array.isArray(input)) throw new Error("JSON object required");
  } catch {
    return Response.json({ error: "Invalid JSON body." }, { status: 400, headers });
  }

  let result: any;
  try {
    result = await tenant(async (client: any, workspaceId: string) => {
    await assertPlanFeature(client, workspaceId, "basic_automation");
    await assertPlanLimit(client, workspaceId, "workflow_runs_per_month", "workflow_runs", 1);
    const workflow = (
      await client.query(
        "select * from workflows where workspace_id=$1 and id=$2",
        [workspaceId, id]
      )
    ).rows[0];

    if (!workflow) return { missing: true };
    if (!workflow.enabled) return { disabled: true };

    const steps = Array.isArray(workflow.definition?.steps)
      ? workflow.definition.steps
      : [];
    if (!steps.length) return { invalid: true };

    const run = (
      await client.query(
        "insert into workflow_runs(workspace_id,workflow_id,status,input,started_at) values($1,$2,'running',$3::jsonb,now()) returning id",
        [workspaceId, id, JSON.stringify(input)]
      )
    ).rows[0];

    await recordUsage(client, workspaceId, null, "workflow_runs", 1, "run");

    // A workflow is one logical unit: do not commit early steps if a later step fails.
    await client.query("SAVEPOINT workflow_actions");
    const output: any[] = [];

    try {
      for (const step of steps) {
        if (step.type === "create_task") {
          const title = String(step.title || "").trim();
          if (!title) throw new Error("Task step has no title");

          const row = await client.query(
            "insert into business_tasks(workspace_id,title,description,priority,source,due_at) values($1,$2,$3,$4,'workflow',$5) returning id,title,status",
            [
              workspaceId,
              title,
              step.description || null,
              ["low", "normal", "high", "urgent"].includes(step.priority)
                ? step.priority
                : "normal",
              step.due_at || null,
            ]
          );
          output.push({ type: step.type, ...row.rows[0] });
        } else if (step.type === "create_appointment") {
          const start = new Date(step.starts_at);
          const end = new Date(step.ends_at);

          if (
            !step.customer_name ||
            !step.service_name ||
            !Number.isFinite(start.getTime()) ||
            !Number.isFinite(end.getTime()) ||
            end <= start
          ) {
            throw new Error("Invalid appointment step");
          }

          const overlap = await client.query(
            "select id from appointments where workspace_id=$1 and status not in ('cancelled','no_show') and starts_at<$3 and ends_at>$2 limit 1",
            [workspaceId, start, end]
          );
          if (overlap.rows.length) {
            throw new Error("Appointment conflicts with an existing booking");
          }

          const row = await client.query(
            "insert into appointments(workspace_id,customer_name,customer_phone,service_name,starts_at,ends_at,timezone,status,source) values($1,$2,$3,$4,$5,$6,$7,'pending','workflow') returning id,customer_name,service_name,starts_at,ends_at,status",
            [
              workspaceId,
              step.customer_name,
              step.customer_phone || null,
              step.service_name,
              start,
              end,
              step.timezone || "UTC",
            ]
          );
          output.push({ type: step.type, ...row.rows[0] });
        } else {
          throw new Error("Unsupported workflow step");
        }
      }

      await client.query("RELEASE SAVEPOINT workflow_actions");
      await client.query(
        "update workflow_runs set status='completed',output=$3::jsonb,finished_at=now() where workspace_id=$1 and id=$2",
        [workspaceId, run.id, JSON.stringify(output)]
      );
      return { run_id: run.id, status: "completed", output };
    } catch (error: any) {
      // Roll back all business side effects while preserving the failed run record.
      await client.query("ROLLBACK TO SAVEPOINT workflow_actions");
      await client.query("RELEASE SAVEPOINT workflow_actions");
      const message = String(error?.message || "Workflow failed");
      await client.query(
        "update workflow_runs set status='failed',error=$3,output='[]'::jsonb,finished_at=now() where workspace_id=$1 and id=$2",
        [workspaceId, run.id, message]
      );
      return { run_id: run.id, status: "failed", error: message, output: [] };
    }
    });
  } catch (error) {
    if (error instanceof PlanLimitError) {
      return Response.json({ error: error.message, code: error.code, limit: error.limit, used: error.used }, { status: 402 });
    }
    if (error && typeof error === "object" && "code" in error && error.code === "PLAN_FEATURE_REQUIRED") {
      return Response.json({ error: "Your current plan does not include workflow automation.", code: "PLAN_FEATURE_REQUIRED" }, { status: 402 });
    }
    throw error;
  }

  if (result === null) {
    return Response.json({ error: "Unauthorized" }, { status: 401, headers });
  }
  if (result.missing) {
    return Response.json({ error: "Workflow not found" }, { status: 404, headers });
  }
  if (result.disabled) {
    return Response.json({ error: "Workflow is disabled" }, { status: 409, headers });
  }
  if (result.invalid) {
    return Response.json({ error: "Workflow has no steps" }, { status: 400, headers });
  }

  return Response.json(result, {
    status: result.status === "failed" ? 422 : 200,
    headers,
  });
}
