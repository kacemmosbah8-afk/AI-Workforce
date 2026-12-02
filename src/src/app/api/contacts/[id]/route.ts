import { tenant } from "@/lib/tenant";

export const runtime = "nodejs";
const headers = { "Cache-Control": "private, no-store" };
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const stages = new Set(["lead", "qualified", "proposal", "customer", "lost"]);
type Context = { params: Promise<{ id: string }> };

export async function PATCH(request: Request, { params }: Context) {
  const { id } = await params;
  if (!uuid.test(id)) return Response.json({ error: "Invalid contact ID." }, { status: 400, headers });
  if (request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json") {
    return Response.json({ error: "Content-Type must be application/json." }, { status: 415, headers });
  }
  const origin = request.headers.get("origin");
  if (origin) {
    try {
      if (new URL(origin).origin !== new URL(request.url).origin) return Response.json({ error: "Cross-origin requests are not allowed." }, { status: 403, headers });
    } catch {
      return Response.json({ error: "Invalid request origin." }, { status: 403, headers });
    }
  } else if (request.headers.get("sec-fetch-site") === "cross-site") {
    return Response.json({ error: "Cross-origin requests are not allowed." }, { status: 403, headers });
  }

  let body: unknown;
  try {
    const raw = await request.text();
    if (new TextEncoder().encode(raw).byteLength > 2000) return Response.json({ error: "Request is too large." }, { status: 413, headers });
    body = JSON.parse(raw);
  } catch {
    return Response.json({ error: "Invalid JSON body." }, { status: 400, headers });
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) return Response.json({ error: "Invalid contact update." }, { status: 400, headers });
  const input = body as Record<string, unknown>;
  const keys = Object.keys(input);
  if (!keys.length || keys.some((key) => !["lifecycle_stage", "assigned_user_id"].includes(key))) {
    return Response.json({ error: "Only lifecycle_stage and assigned_user_id can be updated." }, { status: 400, headers });
  }
  if ("lifecycle_stage" in input && (typeof input.lifecycle_stage !== "string" || !stages.has(input.lifecycle_stage))) {
    return Response.json({ error: "Choose a valid CRM pipeline stage." }, { status: 422, headers });
  }
  const assignee = input.assigned_user_id;
  if ("assigned_user_id" in input && assignee !== null && (typeof assignee !== "string" || !uuid.test(assignee))) {
    return Response.json({ error: "Choose a valid workspace member." }, { status: 422, headers });
  }

  const result = await tenant(async (client, workspaceId) => {
    const contact = await client.query(
      "select id from public.contacts where workspace_id=$1 and id=$2 for update",
      [workspaceId, id],
    );
    if (!contact.rows[0]) return { kind: "missing" as const };
    if (assignee) {
      const member = await client.query(
        "select 1 from public.workspace_members where workspace_id=$1 and user_id=$2 and status='active' limit 1",
        [workspaceId, assignee],
      );
      if (!member.rows[0]) return { kind: "invalid_assignee" as const };
    }
    const assignments: string[] = [];
    const values: unknown[] = [workspaceId, id];
    if ("lifecycle_stage" in input) {
      values.push(input.lifecycle_stage);
      assignments.push("lifecycle_stage=$" + values.length);
    }
    if ("assigned_user_id" in input) {
      values.push(assignee);
      assignments.push("assigned_user_id=$" + values.length);
    }
    const updated = await client.query(
      "update public.contacts set " + assignments.join(",") + ",updated_at=now() where workspace_id=$1 and id=$2 returning id,name,phone,email,channel,lifecycle_stage,assigned_user_id,created_at,updated_at",
      values,
    );
    return { kind: "updated" as const, contact: updated.rows[0] };
  });

  if (result === null) return Response.json({ error: "Unauthorized" }, { status: 401, headers });
  if (result.kind === "missing") return Response.json({ error: "Contact not found." }, { status: 404, headers });
  if (result.kind === "invalid_assignee") return Response.json({ error: "The selected person is not an active member of this workspace." }, { status: 422, headers });
  return Response.json({ contact: result.contact }, { headers });
}
