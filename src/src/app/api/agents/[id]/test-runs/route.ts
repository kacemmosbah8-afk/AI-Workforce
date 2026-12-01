import { tenant } from "@/lib/tenant";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Context = { params: Promise<{ id: string }> };

export async function GET(request: Request, { params }: Context) {
  const { id } = await params;
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
  if (!uuid.test(id)) return Response.json({ error: "Invalid employee ID." }, { status: 400 });
  const url = new URL(request.url);
  const limitRaw = Number(url.searchParams.get("limit") || 20);
  const limit = Number.isFinite(limitRaw) ? Math.max(1, Math.min(50, Math.floor(limitRaw))) : 20;
  const cursor = url.searchParams.get("before");
  if (cursor && !Number.isFinite(Date.parse(cursor))) return Response.json({ error: "Invalid history cursor." }, { status: 400 });
  const result = await tenant(async (client, workspaceId) => {
    const owned = await client.query(
      "select id from agents where workspace_id=$1 and id=$2 and deleted_at is null",
      [workspaceId, id]
    );
    if (!owned.rows[0]) return { missing: true as const, runs: [] };
    const runs = await client.query(
      "select r.id,r.run_type,r.status,r.candidate_version_id,r.baseline_version_id,r.total_count,r.passed_count,r.failed_count,r.blocked_count,r.average_score,r.summary,r.metrics,r.suite_id,s.name as suite_name,r.started_at,r.finished_at,r.created_at,v.version_number as candidate_version_number,b.version_number as baseline_version_number from agent_test_runs r left join agent_test_suites s on s.workspace_id=r.workspace_id and s.agent_id=r.agent_id and s.id=r.suite_id join agent_versions v on v.workspace_id=r.workspace_id and v.id=r.candidate_version_id left join agent_versions b on b.workspace_id=r.workspace_id and b.id=r.baseline_version_id where r.workspace_id=$1 and r.agent_id=$2 and ($3::timestamptz is null or r.created_at < $3::timestamptz) order by r.created_at desc limit $4",
      [workspaceId, id, cursor, limit]
    );
    return { missing: false as const, runs: runs.rows };
  });
  if (result === null) return Response.json({ error: "Unauthorized" }, { status: 401 });
  if (result.missing) return Response.json({ error: "Employee not found" }, { status: 404 });
  return Response.json({ runs: result.runs, next_cursor: result.runs.length === limit ? result.runs[result.runs.length - 1].created_at : null }, {
    headers: { "Cache-Control": "private, no-store" },
  });
}
