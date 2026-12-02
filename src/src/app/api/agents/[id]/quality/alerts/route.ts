import { tenant } from "@/lib/tenant";
import { isJsonRequest, isSameOriginRequest, readJsonObject } from "@/lib/request-security";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Context = { params: Promise<{ id: string }> };

export async function GET(_: Request, { params }: Context) {
  const { id } = await params;
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
  if (!uuid.test(id)) return Response.json({ error: "Invalid employee ID." }, { status: 400 });
  const alerts = await tenant(async (client, workspaceId) => {
    const owned = await client.query("select id from agents where workspace_id=$1 and id=$2 and deleted_at is null", [workspaceId,id]);
    if (!owned.rows[0]) return null;
    const rows = await client.query("select id,alert_type,severity,status,baseline_version_id,candidate_version_id,title,details,created_at,acknowledged_at,resolved_at from agent_quality_alerts where workspace_id=$1 and agent_id=$2 order by created_at desc limit 50", [workspaceId,id]);
    return rows.rows;
  });
  if (alerts === null) return Response.json({ error: "Employee not found" }, { status: 404 });
  return Response.json({ alerts }, { headers: { "Cache-Control": "private, no-store" } });
}

export async function POST(request: Request, { params }: Context) {
  const { id } = await params;
  const idPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
  if (!idPattern.test(id)) return Response.json({ error: "Invalid employee ID." }, { status: 400 });
  if (!isSameOriginRequest(request)) return Response.json({ error: "Cross-origin requests are not allowed." }, { status: 403 });
  if (!isJsonRequest(request)) return Response.json({ error: "Content-Type must be application/json." }, { status: 415 });
  const value = await readJsonObject(request, 2_000);
  if (!value) return Response.json({ error: "Invalid comparison or request is too large." }, { status: 400 });
  if (Object.keys(value).some((key) => !["baseline_version_id","candidate_version_id"].includes(key))) return Response.json({ error: "Unsupported comparison field." }, { status: 400 });
  const baselineId = value.baseline_version_id;
  const candidateId = value.candidate_version_id;
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
  if (typeof baselineId !== "string" || typeof candidateId !== "string" || !uuid.test(baselineId) || !uuid.test(candidateId) || baselineId === candidateId) return Response.json({ error: "Choose two different versions." }, { status: 400 });
  const result = await tenant(async (client, workspaceId) => {
    const versions = await client.query("select id,version_number from agent_versions where workspace_id=$1 and agent_id=$2 and id=any($3::uuid[])", [workspaceId,id,[baselineId,candidateId]]);
    if (versions.rows.length !== 2) return null;
    const rows = await client.query(
      `select distinct on (x.version_id,x.scenario_id) x.version_id,x.scenario_id,x.status,x.score,x.passed from agent_test_results x join agent_test_runs r on r.workspace_id=x.workspace_id and r.id=x.run_id where x.workspace_id=$1 and x.agent_id=$2 and x.version_id=any($3::uuid[]) and r.status in ('passed','failed','partial')
        and (x.scenario_id not like 'custom:%' or exists (select 1 from agent_test_cases tc where tc.workspace_id=x.workspace_id and tc.agent_id=x.agent_id and tc.id=x.case_id and tc.enabled=true and x.created_at>=tc.updated_at)) order by x.version_id,x.scenario_id,x.created_at desc`,
      [workspaceId,id,[baselineId,candidateId]]
    );
    const before = new Map(rows.rows.filter((r: { version_id: string }) => r.version_id===baselineId).map((r: { scenario_id: string }) => [r.scenario_id,r]));
    const after = new Map(rows.rows.filter((r: { version_id: string }) => r.version_id===candidateId).map((r: { scenario_id: string }) => [r.scenario_id,r]));
    const scenarios = [...new Set([...before.keys(),...after.keys()])].map((scenarioId) => {
      const a = before.get(scenarioId) as { score: number|null; passed: boolean|null }|undefined;
      const b = after.get(scenarioId) as { score: number|null; passed: boolean|null }|undefined;
      const delta = a?.score != null && b?.score != null ? Number(b.score)-Number(a.score) : null;
      return { scenario_id: scenarioId, baseline_score: a?.score ?? null, candidate_score: b?.score ?? null, score_delta: delta,
        regressed: !!a && !!b && ((a.passed===true && b.passed===false) || (delta!==null && delta<=-10)) };
    });
    const regressions = scenarios.filter(s=>s.regressed);
    if (!regressions.length) return { created: false, regressions: [] };
    const details = { baseline_version_id: baselineId, candidate_version_id: candidateId, regression_count: regressions.length, regressions };
    const inserted = await client.query(
      "insert into agent_quality_alerts(workspace_id,agent_id,alert_type,severity,baseline_version_id,candidate_version_id,title,details) values($1,$2,'regression_detected','high',$3,$4,$5,$6::jsonb) on conflict (workspace_id,agent_id,alert_type,baseline_version_id,candidate_version_id) where status in ('open','acknowledged') and baseline_version_id is not null and candidate_version_id is not null do nothing returning id,status",
      [workspaceId,id,baselineId,candidateId,regressions.length===1?"Employee quality regression detected":regressions.length+" employee quality regressions detected",JSON.stringify(details)]
    );
    if (inserted.rows[0]) return { created: true, alert: inserted.rows[0], regressions };
    const existing = await client.query("select id,status from agent_quality_alerts where workspace_id=$1 and agent_id=$2 and alert_type='regression_detected' and baseline_version_id=$3 and candidate_version_id=$4 and status in ('open','acknowledged')", [workspaceId,id,baselineId,candidateId]);
    return { created: false, alert: existing.rows[0] ?? null, regressions };
  });
  if (result === null) return Response.json({ error: "Employee or selected versions not found." }, { status: 404 });
  return Response.json(result, { status: result.created ? 201 : 200, headers: { "Cache-Control": "private, no-store" } });
}
