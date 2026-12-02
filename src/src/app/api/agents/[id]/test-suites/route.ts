import { tenant } from "@/lib/tenant";
import { isJsonRequest, isSameOriginRequest, readJsonObject } from "@/lib/request-security";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Context = { params: Promise<{ id: string }> };

export async function GET(_: Request, { params }: Context) {
  const { id } = await params;
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
  if (!uuid.test(id)) return Response.json({ error: "Invalid employee ID." }, { status: 400 });
  const result = await tenant(async (client, workspaceId) => {
    const owned = await client.query("select id from agents where workspace_id=$1 and id=$2 and deleted_at is null", [workspaceId,id]);
    if (!owned.rows[0]) return null;
    const suites = await client.query(
      "select s.id,s.name,s.description,s.created_at,s.updated_at,count(sc.case_id)::int as case_count,coalesce(array_agg(sc.case_id order by sc.position) filter (where sc.case_id is not null),'{}') as case_ids from agent_test_suites s left join agent_test_suite_cases sc on sc.workspace_id=s.workspace_id and sc.agent_id=s.agent_id and sc.suite_id=s.id where s.workspace_id=$1 and s.agent_id=$2 group by s.id order by s.updated_at desc",
      [workspaceId,id]
    );
    return suites.rows;
  });
  if (result === null) return Response.json({ error: "Employee not found" }, { status: 404 });
  return Response.json({ suites: result }, { headers: { "Cache-Control": "private, no-store" } });
}

export async function POST(request: Request, { params }: Context) {
  const { id } = await params;
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
  if (!uuid.test(id)) return Response.json({ error: "Invalid employee ID." }, { status: 400 });
  if (!isSameOriginRequest(request)) return Response.json({ error: "Cross-origin requests are not allowed." }, { status: 403 });
  if (!isJsonRequest(request)) return Response.json({ error: "Content-Type must be application/json." }, { status: 415 });
  const value = await readJsonObject(request, 12_000);
  if (!value) return Response.json({ error: "Invalid test suite or request is too large." }, { status: 400 });
  if (Object.keys(value).some((key) => !["name","description","case_ids"].includes(key))) return Response.json({ error: "Unsupported test suite field." }, { status: 400 });
  const name = typeof value.name === "string" ? value.name.trim() : "";
  const description = typeof value.description === "string" ? value.description.trim().slice(0,1000) : null;
  const caseIds = Array.isArray(value.case_ids) ? [...new Set(value.case_ids)] : [];
  if (name.length < 2 || name.length > 120 || caseIds.length > 100 || caseIds.some(x => typeof x !== "string" || !uuid.test(x))) {
    return Response.json({ error: "Provide a suite name and up to 100 valid test case IDs." }, { status: 400 });
  }
  const result = await tenant(async (client, workspaceId) => {
    const owned = await client.query("select id from agents where workspace_id=$1 and id=$2 and deleted_at is null", [workspaceId,id]);
    if (!owned.rows[0]) return null;
    if (caseIds.length) {
      const cases = await client.query("select id from agent_test_cases where workspace_id=$1 and agent_id=$2 and enabled=true and id=any($3::uuid[])", [workspaceId,id,caseIds]);
      if (cases.rows.length !== caseIds.length) return { invalidCases: true as const };
    }
    const created = await client.query("insert into agent_test_suites(workspace_id,agent_id,name,description,created_by) values($1,$2,$3,$4,nullif(current_setting('app.user_id',true),'')::uuid) returning id,name,description,created_at", [workspaceId,id,name,description]);
    for (let i=0;i<caseIds.length;i++) {
      await client.query("insert into agent_test_suite_cases(workspace_id,agent_id,suite_id,case_id,position) values($1,$2,$3,$4,$5)", [workspaceId,id,created.rows[0].id,caseIds[i],i]);
    }
    return { invalidCases: false as const, suite: created.rows[0], case_count: caseIds.length };
  });
  if (result === null) return Response.json({ error: "Employee not found" }, { status: 404 });
  if (result.invalidCases) return Response.json({ error: "One or more test cases do not belong to this employee or are disabled." }, { status: 400 });
  return Response.json(result, { status: 201 });
}
