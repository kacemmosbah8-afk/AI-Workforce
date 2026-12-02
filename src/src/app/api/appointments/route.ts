import { tenant } from "@/lib/tenant";

export const runtime = "nodejs";
const headers = { "Cache-Control": "private, no-store" };
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const statuses = new Set(["pending", "confirmed", "cancelled", "completed", "no_show"]);

export async function GET(request: Request) {
  const url = new URL(request.url);
  const from = url.searchParams.get("from");
  const to = url.searchParams.get("to");
  if ((from && !Number.isFinite(Date.parse(from))) || (to && !Number.isFinite(Date.parse(to)))) {
    return Response.json({ error: "Invalid appointment date filter." }, { status: 400, headers });
  }
  if (from && to && Date.parse(from) > Date.parse(to)) return Response.json({ error: "The date range is reversed." }, { status: 400, headers });
  const result = await tenant(async (client, workspaceId) => {
    const values: unknown[] = [workspaceId];
    let where = "workspace_id=$1";
    if (from) { values.push(from); where += " and ends_at >= $" + values.length; }
    if (to) { values.push(to); where += " and starts_at <= $" + values.length; }
    return (await client.query("select * from public.appointments where " + where + " order by starts_at asc limit 300", values)).rows;
  });
  return result === null
    ? Response.json({ error: "Unauthorized" }, { status: 401, headers })
    : Response.json({ appointments: result }, { headers });
}

export async function POST(request: Request) {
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
    if (new TextEncoder().encode(raw).byteLength > 8000) return Response.json({ error: "Request is too large." }, { status: 413, headers });
    body = JSON.parse(raw);
  } catch {
    return Response.json({ error: "Invalid JSON body." }, { status: 400, headers });
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) return Response.json({ error: "Invalid request body." }, { status: 400, headers });
  const input = body as Record<string, unknown>;
  const allowedKeys = new Set(["agent_id", "customer_name", "customer_phone", "customer_email", "service_name", "starts_at", "ends_at", "timezone", "status", "notes"]);
  if (Object.keys(input).some((key) => !allowedKeys.has(key))) return Response.json({ error: "Unsupported appointment fields." }, { status: 400, headers });

  const customer = typeof input.customer_name === "string" ? input.customer_name.trim() : "";
  const service = typeof input.service_name === "string" ? input.service_name.trim() : "";
  const phone = typeof input.customer_phone === "string" ? input.customer_phone.trim() : "";
  const email = typeof input.customer_email === "string" ? input.customer_email.trim().toLowerCase() : "";
  const timezone = typeof input.timezone === "string" && input.timezone.trim() ? input.timezone.trim() : "UTC";
  const start = new Date(String(input.starts_at || ""));
  const end = new Date(String(input.ends_at || ""));
  const status = typeof input.status === "string" ? input.status : "pending";
  const agentId = input.agent_id ?? null;
  const notes = typeof input.notes === "string" ? input.notes.trim() : "";
  let validTimezone = true;
  try { new Intl.DateTimeFormat("en-US", { timeZone: timezone }); } catch { validTimezone = false; }

  if (!customer || customer.length > 120 || !service || service.length > 160 ||
      phone.length > 24 || email.length > 254 || notes.length > 4000 ||
      (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) ||
      (phone && !/^\+?[1-9]\d{6,14}$/.test(phone)) ||
      !validTimezone || timezone.length > 80 ||
      !Number.isFinite(start.getTime()) || !Number.isFinite(end.getTime()) || end <= start ||
      !statuses.has(status) || (agentId !== null && (typeof agentId !== "string" || !uuid.test(agentId)))) {
    return Response.json({ error: "Provide valid customer details, service, timezone, status and time range." }, { status: 400, headers });
  }

  const result = await tenant(async (client, workspaceId) => {
    // All booking paths use this workspace lock so concurrent requests cannot both pass availability checks.
    await client.query("select pg_advisory_xact_lock(hashtext($1),hashtext('appointments'))", [workspaceId]);
    if (agentId) {
      const agent = await client.query("select 1 from public.agents where workspace_id=$1 and id=$2 and deleted_at is null limit 1", [workspaceId, agentId]);
      if (!agent.rows[0]) return { invalidAgent: true as const };
    }
    const conflict = await client.query(
      "select id from public.appointments where workspace_id=$1 and status not in ('cancelled','no_show') and starts_at < $3 and ends_at > $2 limit 1",
      [workspaceId, start.toISOString(), end.toISOString()],
    );
    if (conflict.rows.length) return { conflict: true as const };
    const inserted = await client.query(
      "insert into public.appointments(workspace_id,agent_id,customer_name,customer_phone,customer_email,service_name,starts_at,ends_at,timezone,status,source,notes) values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'manual',$11) returning *",
      [workspaceId, agentId, customer, phone || null, email || null, service, start.toISOString(), end.toISOString(), timezone, status, notes || null],
    );
    return { appointment: inserted.rows[0] as Record<string, unknown> };
  });
  if (result === null) return Response.json({ error: "Unauthorized" }, { status: 401, headers });
  if ("invalidAgent" in result) return Response.json({ error: "The selected AI employee is not active in this workspace." }, { status: 422, headers });
  if ("conflict" in result) return Response.json({ error: "This time overlaps an existing appointment." }, { status: 409, headers });
  return Response.json(result, { status: 201, headers });
}
