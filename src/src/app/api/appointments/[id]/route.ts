import { tenant } from "@/lib/tenant";
import { readJsonObject } from "@/lib/request-security";
import { wakeWorkflowEventWorker } from "@/lib/workflow-event-wake";

export const runtime = "nodejs";
const headers = { "Cache-Control": "private, no-store" };
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const allowed = new Set(["pending", "confirmed", "cancelled", "completed", "no_show"]);
type Context = { params: Promise<{ id: string }> };

export async function PATCH(request: Request, { params }: Context) {
  const { id } = await params;
  if (!uuid.test(id)) return Response.json({ error: "Invalid appointment ID." }, { status: 400, headers });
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

  const input = await readJsonObject(request, 5_000);
  if (!input) return Response.json({ error: "Invalid JSON object or request is too large." }, { status: 400, headers });
  if (!input.status || typeof input.status !== "string" || !allowed.has(input.status) ||
      Object.keys(input).some((key) => !["status", "notes"].includes(key)) ||
      ("notes" in input && input.notes !== null && typeof input.notes !== "string") ||
      (typeof input.notes === "string" && input.notes.length > 4000)) {
    return Response.json({ error: "Provide a valid appointment status and optional notes (up to 4,000 characters)." }, { status: 422, headers });
  }

  const result = await tenant(async (client, workspaceId) => {
    const updated = await client.query(
      "update public.appointments set status=$1,notes=case when $2::boolean then $3::text else notes end,updated_at=now() where id=$4 and workspace_id=$5 returning *",
      [input.status, "notes" in input, input.notes ?? null, id, workspaceId],
    );
    return updated.rows[0] || null;
  });
  if (result === null) return Response.json({ error: "Unauthorized" }, { status: 401, headers });
  if (!result) return Response.json({ error: "Appointment not found." }, { status: 404, headers });
  wakeWorkflowEventWorker();
  return Response.json({ appointment: result }, { headers });
}
