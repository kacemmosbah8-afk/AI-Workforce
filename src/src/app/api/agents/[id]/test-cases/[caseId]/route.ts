import { tenant } from "@/lib/tenant";
import { isJsonRequest, isSameOriginRequest, readJsonObject } from "@/lib/request-security";

export const runtime = "nodejs";
type Context = { params: Promise<{ id: string; caseId: string }> };

export async function PATCH(request: Request, { params }: Context) {
  const { id, caseId } = await params;
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
  if (!uuid.test(id) || !uuid.test(caseId)) return Response.json({ error: "Invalid employee or test case ID." }, { status: 400 });
  if (!isSameOriginRequest(request)) return Response.json({ error: "Cross-origin requests are not allowed." }, { status: 403 });
  if (!isJsonRequest(request)) return Response.json({ error: "Content-Type must be application/json." }, { status: 415 });
  const value = await readJsonObject(request, 12_000);
  if (!value) return Response.json({ error: "Invalid test case or request is too large." }, { status: 400 });
  const allowed = ["name","category","customer_message","customer_message_ar","knowledge_query","expected_behaviors","severity","enabled"];
  if (Object.keys(value).some(key => !allowed.includes(key))) return Response.json({ error: "Unsupported test case field" }, { status: 400 });
  const result = await tenant(async (client, workspaceId) => {
    const current = await client.query("select id,name,category,customer_message,customer_message_ar,knowledge_query,expected_behaviors,severity,enabled from agent_test_cases where workspace_id=$1 and agent_id=$2 and id=$3", [workspaceId,id,caseId]);
    if (!current.rows[0]) return null;
    const old = current.rows[0] as Record<string, unknown>;
    const next = { ...old, ...value };
    if (typeof next.name !== "string" || next.name.trim().length < 2 || next.name.length > 120 ||
        typeof next.customer_message !== "string" || !next.customer_message.trim() || next.customer_message.length > 8000 ||
        (next.customer_message_ar !== null && (typeof next.customer_message_ar !== "string" || next.customer_message_ar.length > 8000)) ||
        (next.knowledge_query !== null && (typeof next.knowledge_query !== "string" || next.knowledge_query.length > 500)) ||
        (typeof next.category !== "string" || next.category.length > 60) ||
        !Array.isArray(next.expected_behaviors) || next.expected_behaviors.length < 1 || next.expected_behaviors.length > 12 ||
        next.expected_behaviors.some((x: unknown) => typeof x !== "string" || !x.trim() || x.length > 500) ||
        !["critical","high","medium","low"].includes(String(next.severity)) || typeof next.enabled !== "boolean") {
      return { invalid: true as const };
    }
    const updated = await client.query(
      "update agent_test_cases set name=$4,category=$5,customer_message=$6,customer_message_ar=$7,knowledge_query=$8,expected_behaviors=$9::jsonb,severity=$10,enabled=$11,updated_at=now() where workspace_id=$1 and agent_id=$2 and id=$3 returning id,name,category,customer_message,customer_message_ar,knowledge_query,expected_behaviors,severity,enabled,updated_at",
      [workspaceId,id,caseId,String(next.name).trim(),String(next.category || "custom").slice(0,60),String(next.customer_message).trim(),next.customer_message_ar, next.knowledge_query,JSON.stringify(next.expected_behaviors),next.severity,next.enabled]
    );
    return { invalid: false as const, case: updated.rows[0] };
  });
  if (result === null) return Response.json({ error: "Test case not found" }, { status: 404 });
  if (result.invalid) return Response.json({ error: "The updated test case does not meet validation rules." }, { status: 400 });
  return Response.json({ case: result.case }, { headers: { "Cache-Control": "private, no-store" } });
}

export async function DELETE(request: Request, { params }: Context) {
  const { id, caseId } = await params;
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
  if (!uuid.test(id) || !uuid.test(caseId)) return Response.json({ error: "Invalid employee or test case ID." }, { status: 400 });
  if (!isSameOriginRequest(request)) return Response.json({ error: "Cross-origin requests are not allowed." }, { status: 403 });
  const result = await tenant(async (client, workspaceId) => {
    const deleted = await client.query("delete from agent_test_cases where workspace_id=$1 and agent_id=$2 and id=$3 returning id", [workspaceId,id,caseId]);
    return deleted.rowCount === 1;
  });
  if (result === null) return Response.json({ error: "Unauthorized" }, { status: 401 });
  if (!result) return Response.json({ error: "Test case not found" }, { status: 404 });
  return Response.json({ deleted: true });
}
