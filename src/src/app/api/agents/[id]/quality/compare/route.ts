import { tenant } from "@/lib/tenant";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Context = { params: Promise<{ id: string }> };

export async function GET(request: Request, { params }: Context) {
  const { id } = await params;
  const employeeIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
  if (!employeeIdPattern.test(id)) return Response.json({ error: "Invalid employee ID." }, { status: 400 });
  const url = new URL(request.url);
  const baselineId = url.searchParams.get("baseline_version_id");
  const candidateId = url.searchParams.get("candidate_version_id");
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
  if (!baselineId || !candidateId || !uuid.test(baselineId) || !uuid.test(candidateId) || baselineId === candidateId) {
    return Response.json({ error: "Choose two different employee versions to compare." }, { status: 400 });
  }
  const result = await tenant(async (client, workspaceId) => {
    const versions = await client.query(
      "select id,version_number,model_name,created_at from agent_versions where workspace_id=$1 and agent_id=$2 and id=any($3::uuid[])",
      [workspaceId, id, [baselineId, candidateId]]
    );
    if (versions.rows.length !== 2) return null;
    const rows = await client.query(
      "select distinct on (x.version_id,x.scenario_id) x.version_id,x.scenario_id,x.status,x.score,x.passed,x.evaluation,x.created_at from agent_test_results x join agent_test_runs r on r.workspace_id=x.workspace_id and r.id=x.run_id where x.workspace_id=$1 and x.agent_id=$2 and x.version_id=any($3::uuid[]) and r.status in ('passed','failed','partial')
        and (x.scenario_id not like 'custom:%' or exists (select 1 from agent_test_cases tc where tc.workspace_id=x.workspace_id and tc.agent_id=x.agent_id and tc.id=x.case_id and tc.enabled=true and x.created_at>=tc.updated_at))
        and (x.scenario_id not like 'custom:%' or exists (select 1 from agent_test_cases tc where tc.workspace_id=x.workspace_id and tc.agent_id=x.agent_id and tc.id=x.case_id and tc.enabled=true and x.created_at>=tc.updated_at)) order by x.version_id,x.scenario_id,x.created_at desc",
      [workspaceId, id, [baselineId, candidateId]]
    );
    return { versions: versions.rows, results: rows.rows };
  });
  if (result === null) return Response.json({ error: "Employee or one of the selected versions was not found." }, { status: 404 });
  const baseline = result.versions.find((v: { id: string }) => v.id === baselineId);
  const candidate = result.versions.find((v: { id: string }) => v.id === candidateId);
  const baselineRows = new Map(result.results.filter((r: { version_id: string }) => r.version_id === baselineId).map((r: { scenario_id: string }) => [r.scenario_id, r]));
  const candidateRows = new Map(result.results.filter((r: { version_id: string }) => r.version_id === candidateId).map((r: { scenario_id: string }) => [r.scenario_id, r]));
  const scenarios = [...new Set([...baselineRows.keys(), ...candidateRows.keys()])].map((scenarioId) => {
    const before = baselineRows.get(scenarioId) as { score: number | null; passed: boolean | null; status: string } | undefined;
    const after = candidateRows.get(scenarioId) as { score: number | null; passed: boolean | null; status: string } | undefined;
    const delta = before?.score != null && after?.score != null ? Number(after.score) - Number(before.score) : null;
    const regressed = !!before && !!after && ((before.passed === true && after.passed === false) || (delta !== null && delta <= -10));
    const improved = !!before && !!after && ((before.passed === false && after.passed === true) || (delta !== null && delta >= 10));
    return { scenario_id: scenarioId, baseline: before ?? null, candidate: after ?? null, score_delta: delta, regressed, improved };
  });
  const comparable = scenarios.filter((s) => s.baseline && s.candidate && s.baseline.score !== null && s.candidate.score !== null);
  const regressions = scenarios.filter((s) => s.regressed);
  const improvements = scenarios.filter((s) => s.improved);
  return Response.json({
    baseline_version: baseline,
    candidate_version: candidate,
    scenarios,
    summary: {
      comparable_scenarios: comparable.length,
      regressions: regressions.length,
      improvements: improvements.length,
      missing_baseline: scenarios.filter((s) => !s.baseline).length,
      missing_candidate: scenarios.filter((s) => !s.candidate).length,
      unscored_scenarios: scenarios.filter((s) => (s.baseline && s.baseline.score === null) || (s.candidate && s.candidate.score === null)).length,
      verdict: regressions.length ? "regression_detected" : comparable.length && scenarios.every(s => s.baseline && s.candidate && s.baseline.score !== null && s.candidate.score !== null) ? "no_regression_detected" : "insufficient_evidence",
    },
    note: "Comparison uses the latest persisted result for each scenario and version. A missing test is not treated as a pass.",
  }, { headers: { "Cache-Control": "private, no-store" } });
}
