import { tenant } from "@/lib/tenant";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const privateHeaders = { "Cache-Control": "private, no-store" };

export async function GET(request: Request) {
  const url = new URL(request.url);
  const rawLimit = Number(url.searchParams.get("limit") || 25);
  const limit = Number.isFinite(rawLimit) ? Math.max(1, Math.min(50, Math.floor(rawLimit))) : 25;
  const before = url.searchParams.get("before");
  if (before && !Number.isFinite(Date.parse(before))) {
    return Response.json({ error: "Invalid history cursor." }, { status: 400, headers: privateHeaders });
  }

  const result = await tenant(async (client, workspaceId) => {
    const member = await client.query(
      "select role from public.workspace_members where workspace_id=$1 and user_id::text=current_setting('app.user_id',true) and status='active' limit 1",
      [workspaceId],
    );
    if (!["owner", "admin"].includes(member.rows[0]?.role)) return { forbidden: true as const, runs: [] };
    const runs = await client.query(
      "select r.id,r.status,r.plan,r.results,r.started_at,r.completed_at,r.created_at,supervisor.name as supervisor_name " +
      "from public.agent_orchestration_runs r " +
      "join public.agents supervisor on supervisor.workspace_id=r.workspace_id and supervisor.id=r.supervisor_agent_id " +
      "where r.workspace_id=$1 and ($2::timestamptz is null or r.started_at < $2::timestamptz) " +
      "order by r.started_at desc limit $3",
      [workspaceId, before, limit],
    );
    return { forbidden: false as const, runs: runs.rows };
  });

  if (result === null) return Response.json({ error: "Unauthorized" }, { status: 401, headers: privateHeaders });
  if (result.forbidden) return Response.json({ error: "Workspace owner/admin access is required." }, { status: 403, headers: privateHeaders });
  return Response.json({
    runs: result.runs,
    next_cursor: result.runs.length === limit ? result.runs[result.runs.length - 1].started_at : null,
  }, { headers: privateHeaders });
}
