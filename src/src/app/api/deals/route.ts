import { tenant } from "@/lib/tenant";
import { readJsonObject } from "@/lib/request-security";
import { wakeWorkflowEventWorker } from "@/lib/workflow-event-wake";

export const runtime = "nodejs";
const headers = { "Cache-Control": "private, no-store" };
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const stages = new Set(["lead","qualified","proposal","negotiation","won","lost"]);

function sameOrigin(request: Request) {
  const origin = request.headers.get("origin");
  if (origin) {
    try { return new URL(origin).origin === new URL(request.url).origin; }
    catch { return false; }
  }
  return request.headers.get("sec-fetch-site") !== "cross-site";
}

export async function GET() {
  const result = await tenant(async (client, workspaceId) => {
    const deals = await client.query(
      `select d.*,c.name contact_name,c.email contact_email,c.phone contact_phone,
              p.full_name owner_name
         from public.crm_deals d
         join public.contacts c on c.workspace_id=d.workspace_id and c.id=d.contact_id
         left join public.profiles p on p.id=d.owner_user_id
        where d.workspace_id=$1
        order by d.updated_at desc,d.created_at desc
        limit 500`,
      [workspaceId],
    );
    return deals.rows;
  });
  return result === null
    ? Response.json({ error: "Unauthorized" }, { status: 401, headers })
    : Response.json({ deals: result }, { headers });
}

export async function POST(request: Request) {
  if (!sameOrigin(request)) return Response.json({ error: "Cross-origin requests are not allowed." }, { status: 403, headers });
  if (request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json") {
    return Response.json({ error: "Content-Type must be application/json." }, { status: 415, headers });
  }
  const body = await readJsonObject(request, 10_000);
  if (!body) return Response.json({ error: "Invalid JSON object or request is too large." }, { status: 400, headers });
  const allowed = ["contact_id","title","amount","currency","stage","probability","expected_close_date","source","notes","owner_user_id"];
  if (Object.keys(body).some((key) => !allowed.includes(key))) return Response.json({ error: "Unexpected deal fields." }, { status: 400, headers });

  const contactId = typeof body.contact_id === "string" ? body.contact_id : "";
  const title = typeof body.title === "string" ? body.title.trim() : "";
  const amount = body.amount === undefined ? 0 : Number(body.amount);
  const currency = typeof body.currency === "string" ? body.currency.toUpperCase() : "USD";
  const stage = typeof body.stage === "string" ? body.stage : "lead";
  const probability = body.probability === undefined ? (stage === "won" ? 100 : stage === "lost" ? 0 : 10) : Number(body.probability);
  const closeDate = body.expected_close_date === undefined || body.expected_close_date === "" ? null : body.expected_close_date;
  const source = typeof body.source === "string" ? body.source.trim() : "";
  const notes = typeof body.notes === "string" ? body.notes.trim() : "";
  const ownerId = body.owner_user_id === undefined || body.owner_user_id === "" ? null : body.owner_user_id;

  if (!uuid.test(contactId) || !title || title.length > 200 ||
      !Number.isFinite(amount) || amount < 0 || amount > 999999999999.99 ||
      !/^[A-Z]{3}$/.test(currency) || !stages.has(stage) ||
      !Number.isInteger(probability) || probability < 0 || probability > 100 ||
      (closeDate !== null && (typeof closeDate !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(closeDate))) ||
      source.length > 120 || notes.length > 5000 ||
      (ownerId !== null && (typeof ownerId !== "string" || !uuid.test(ownerId)))) {
    return Response.json({ error: "Check the deal title, contact, amount, currency, stage, probability and optional fields." }, { status: 422, headers });
  }

  const result = await tenant(async (client, workspaceId) => {
    const contact = await client.query("select id from public.contacts where workspace_id=$1 and id=$2", [workspaceId,contactId]);
    if (!contact.rows[0]) return { kind: "missing_contact" as const };
    const actor = await client.query("select current_setting('app.user_id',true)::uuid as user_id");
    const createdBy = actor.rows[0]?.user_id || null;
    if (ownerId) {
      const member = await client.query(
        "select 1 from public.workspace_members where workspace_id=$1 and user_id=$2 and status='active' limit 1",
        [workspaceId,ownerId],
      );
      if (!member.rows[0]) return { kind: "invalid_owner" as const };
    }
    const inserted = await client.query(
      `insert into public.crm_deals
        (workspace_id,contact_id,title,amount,currency,stage,probability,expected_close_date,source,notes,owner_user_id,created_by)
       values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
       returning *`,
      [workspaceId,contactId,title,amount,currency,stage,probability,closeDate,source||null,notes||null,ownerId,createdBy],
    );
    return { kind: "created" as const, deal: inserted.rows[0] };
  });
  if (result === null) return Response.json({ error: "Unauthorized" }, { status: 401, headers });
  if (result.kind === "missing_contact") return Response.json({ error: "Choose a contact in this workspace." }, { status: 422, headers });
  if (result.kind === "invalid_owner") return Response.json({ error: "The selected owner is not an active workspace member." }, { status: 422, headers });
  wakeWorkflowEventWorker();
  return Response.json({ deal: result.deal }, { status: 201, headers });
}
