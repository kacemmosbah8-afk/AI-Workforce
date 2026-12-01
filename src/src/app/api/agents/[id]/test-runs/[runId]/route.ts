import { tenant } from "@/lib/tenant";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Context = { params: Promise<{ id: string; runId: string }> };

export async function GET(_: Request, { params }: Context) {
  const { id, runId } = await params;
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
  if (!uuid.test(id) || !uuid.test(runId)) return Response.json({ error: "Invalid employee or test run ID." }, { status: 400 });
  const result = await tenant(async (client, workspaceId) => {
    const run = await client.query(
      "select r.id,r.run_type,r.status,r.candidate_version_id,r.baseline_version_id,r.total_count,r.passed_count,r.failed_count,r.blocked_count,r.average_score,r.summary,r.metrics,r.suite_id,s.name as suite_name,r.started_at,r.finished_at,r.created_at,v.version_number as candidate_version_number,b.version_number as baseline_version_number from agent_test_runs r left join agent_test_suites s on s.workspace_id=r.workspace_id and s.agent_id=r.agent_id and s.id=r.suite_id join agent_versions v on v.workspace_id=r.workspace_id and v.id=r.candidate_version_id left join agent_versions b on b.workspace_id=r.workspace_id and b.id=r.baseline_version_id where r.workspace_id=$1 and r.agent_id=$2 and r.id=$3",
      [workspaceId, id, runId]
    );
    if (!run.rows[0]) return null;
    const results = await client.query(
      "select id,case_id,scenario_id,version_id,status,language,customer_message,employee_reply,evaluation,score,passed,error_code,metrics,retrieved_sources,created_at from agent_test_results where workspace_id=$1 and run_id=$2 order by created_at,id",
      [workspaceId, runId]
    );
    return { run: run.rows[0], results: results.rows };
  });
  if (result === null) return Response.json({ error: "Unauthorized or test run not found" }, { status: 404 });
  return Response.json(result, { headers: { "Cache-Control": "private, no-store" } });
}
