import { tenant } from "@/lib/tenant";
import { isJsonRequest, isSameOriginRequest, readJsonObject } from "@/lib/request-security";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Context = { params: Promise<{ id: string }> };
const severities = new Set(["critical", "high", "medium", "low"]);

export async function GET(_: Request, { params }: Context) {
  const { id } = await params;
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
  if (!uuid.test(id)) return Response.json({ error: "Invalid employee ID." }, { status: 400 });
  const result = await tenant(async (client, workspaceId) => {
    const owned = await client.query("select id from agents where workspace_id=$1 and id=$2 and deleted_at is null", [workspaceId, id]);
    if (!owned.rows[0]) return null;
    const cases = await client.query("select id,name,category,customer_message,customer_message_ar,knowledge_query,expected_behaviors,severity,enabled,created_at,updated_at from agent_test_cases where workspace_id=$1 and agent_id=$2 order by created_at desc", [workspaceId, id]);
    return cases.rows;
  });
  if (result === null) return Response.json({ error: "Unauthorized or employee not found" }, { status: 404 });
  return Response.json({ cases: result }, { headers: { "Cache-Control": "private, no-store" } });
}

export async function POST(request: Request, { params }: Context) {
  const { id } = await params;
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
  if (!uuid.test(id)) return Response.json({ error: "Invalid employee ID." }, { status: 400 });
  if (!isSameOriginRequest(request)) return Response.json({ error: "Cross-origin requests are not allowed." }, { status: 403 });
  if (!isJsonRequest(request)) return Response.json({ error: "Content-Type must be application/json." }, { status: 415 });
  const value = await readJsonObject(request, 12_000);
  if (!value) return Response.json({ error: "Invalid test case or request is too large." }, { status: 400 });
  const name = typeof value.name === "string" ? value.name.trim() : "";
  const customerMessage = typeof value.customer_message === "string" ? value.customer_message.trim() : "";
  const customerMessageAr = typeof value.customer_message_ar === "string" ? value.customer_message_ar.trim() : null;
  const category = typeof value.category === "string" ? value.category.trim().slice(0, 60) : "custom";
  const severity = typeof value.severity === "string" ? value.severity : "medium";
  const knowledgeQuery = typeof value.knowledge_query === "string" ? value.knowledge_query.trim() : null;
  const expected = Array.isArray(value.expected_behaviors) ? value.expected_behaviors : [];
  if (name.length < 2 || name.length > 120 || customerMessage.length < 1 || customerMessage.length > 8000 ||
      (customerMessageAr !== null && customerMessageAr.length > 8000) || !severities.has(severity) ||
      expected.length < 1 || expected.length > 12 || expected.some(x => typeof x !== "string" || !x.trim() || x.length > 500) ||
      (knowledgeQuery !== null && knowledgeQuery.length > 500)) {
    return Response.json({ error: "Check the test title, customer messages, expected behaviours, severity and knowledge query." }, { status: 400 });
  }
  const result = await tenant(async (client, workspaceId) => {
    const owned = await client.query("select id from agents where workspace_id=$1 and id=$2 and deleted_at is null", [workspaceId, id]);
    if (!owned.rows[0]) return null;
    const created = await client.query(
      "insert into agent_test_cases(workspace_id,agent_id,name,category,customer_message,customer_message_ar,knowledge_query,expected_behaviors,severity,created_by) values($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9,nullif(current_setting('app.user_id',true),'')::uuid) returning id,name,category,customer_message,customer_message_ar,knowledge_query,expected_behaviors,severity,enabled,created_at",
      [workspaceId, id, name, category, customerMessage, customerMessageAr, knowledgeQuery, JSON.stringify(expected), severity]
    );
    return created.rows[0];
  });
  if (result === null) return Response.json({ error: "Employee not found" }, { status: 404 });
  return Response.json({ case: result }, { status: 201, headers: { "Cache-Control": "private, no-store" } });
}
