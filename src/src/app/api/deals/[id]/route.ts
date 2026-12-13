import { tenant } from "@/lib/tenant";
import { readJsonObject } from "@/lib/request-security";
import { wakeWorkflowEventWorker } from "@/lib/workflow-event-wake";

export const runtime = "nodejs";
const headers = { "Cache-Control": "private, no-store" };
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const stages = new Set(["lead","qualified","proposal","negotiation","won","lost"]);
type Context = { params: Promise<{ id: string }> };

function sameOrigin(request: Request) {
  const origin = request.headers.get("origin");
  if (origin) {
    try { return new URL(origin).origin === new URL(request.url).origin; }
    catch { return false; }
  }
  return request.headers.get("sec-fetch-site") !== "cross-site";
}

export async function PATCH(request: Request, { params }: Context) {
  const { id } = await params;
  if (!uuid.test(id)) return Response.json({ error: "Invalid deal ID." }, { status: 400, headers });
  if (!sameOrigin(request)) return Response.json({ error: "Cross-origin requests are not allowed." }, { status: 403, headers });
  if (request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json") {
    return Response.json({ error: "Content-Type must be application/json." }, { status: 415, headers });
  }
  const body = await readJsonObject(request, 10_000);
  if (!body || !Object.keys(body).length) return Response.json({ error: "A deal update is required." }, { status: 400, headers });
  const allowed = ["contact_id","title","amount","currency","stage","probability","expected_close_date","source","notes","owner_user_id"];
  if (Object.keys(body).some((key) => !allowed.includes(key))) return Response.json({ error: "Unexpected deal fields." }, { status: 400, headers });

  if ("contact_id" in body && (typeof body.contact_id !== "string" || !uuid.test(body.contact_id))) return Response.json({ error: "Invalid contact ID." }, { status: 422, headers });
  if ("title" in body && (typeof body.title !== "string" || !body.title.trim() || body.title.trim().length > 200)) return Response.json({ error: "Deal title must contain 1–200 characters." }, { status: 422, headers });
  if ("amount" in body && (!Number.isFinite(Number(body.amount)) || Number(body.amount) < 0 || Number(body.amount) > 999999999999.99)) return Response.json({ error: "Deal amount must be a non-negative number." }, { status: 422, headers });
  if ("currency" in body && (typeof body.currency !== "string" || !/^[A-Za-z]{3}$/.test(body.currency))) return Response.json({ error: "Currency must be a three-letter code." }, { status: 422, headers });
  if ("stage" in body && (typeof body.stage !== "string" || !stages.has(body.stage))) return Response.json({ error: "Choose a valid sales pipeline stage." }, { status: 422, headers });
  if ("probability" in body && (!Number.isInteger(Number(body.probability)) || Number(body.probability) < 0 || Number(body.probability) > 100)) return Response.json({ error: "Probability must be between 0 and 100." }, { status: 422, headers });
  if ("expected_close_date" in body && body.expected_close_date !== null && body.expected_close_date !== "" && (typeof body.expected_close_date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(body.expected_close_date))) return Response.json({ error: "Expected close date must use YYYY-MM-DD." }, { status: 422, headers });
  if ("source" in body && (typeof body.source !== "string" || body.source.length > 120)) return Response.json({ error: "Source is too long." }, { status: 422, headers });
  if ("notes" in body && (typeof body.notes !== "string" || body.notes.length > 5000)) return Response.json({ error: "Notes are too long." }, { status: 422, headers });
  if ("owner_user_id" in body && body.owner_user_id !== null && body.owner_user_id !== "" && (typeof body.owner_user_id !== "string" || !uuid.test(body.owner_user_id))) return Response.json({ error: "Invalid deal owner." }, { status: 422, headers });

  const result = await tenant(async (client, workspaceId) => {
    const current = await client.query("select id from public.crm_deals where workspace_id=$1 and id=$2 for update", [workspaceId,id]);
    if (!current.rows[0]) return { kind: "missing" as const };
    if (typeof body.contact_id === "string") {
      const contact = await client.query("select id from public.contacts where workspace_id=$1 and id=$2", [workspaceId,body.contact_id]);
      if (!contact.rows[0]) return { kind: "missing_contact" as const };
    }
    const owner = body.owner_user_id === "" ? null : body.owner_user_id;
    if (owner) {
      const member = await client.query("select 1 from public.workspace_members where workspace_id=$1 and user_id=$2 and status='active' limit 1", [workspaceId,owner]);
      if (!member.rows[0]) return { kind: "invalid_owner" as const };
    }
    const columns: Record<string,string> = {
      contact_id:"contact_id",title:"title",amount:"amount",currency:"currency",stage:"stage",
      probability:"probability",expected_close_date:"expected_close_date",source:"source",notes:"notes",owner_user_id:"owner_user_id",
    };
    const values: unknown[] = [workspaceId,id];
    const assignments: string[] = [];
    for (const [key,column] of Object.entries(columns)) {
      if (!(key in body)) continue;
      let value = (body as Record<string,unknown>)[key];
      if (key === "title" || key === "source" || key === "notes") value = typeof value === "string" && value.trim() ? value.trim() : null;
      if (key === "currency" && typeof value === "string") value = value.toUpperCase();
      if (key === "expected_close_date" && value === "") value = null;
      if (key === "owner_user_id" && value === "") value = null;
      values.push(value);
      assignments.push(column + "=$" + values.length);
    }
    const updated = await client.query(
      "update public.crm_deals set " + assignments.join(",") + ",updated_at=now() where workspace_id=$1 and id=$2 returning *",
      values,
    );
    return { kind: "updated" as const, deal: updated.rows[0] };
  });
  if (result === null) return Response.json({ error: "Unauthorized" }, { status: 401, headers });
  if (result.kind === "missing") return Response.json({ error: "Deal not found." }, { status: 404, headers });
  if (result.kind === "missing_contact") return Response.json({ error: "Choose a contact in this workspace." }, { status: 422, headers });
  if (result.kind === "invalid_owner") return Response.json({ error: "The selected owner is not an active workspace member." }, { status: 422, headers });
  wakeWorkflowEventWorker();
  return Response.json({ deal: result.deal }, { headers });
}
