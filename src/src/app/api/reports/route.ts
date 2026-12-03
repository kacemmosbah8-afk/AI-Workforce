import { tenant } from "@/lib/tenant";

export const runtime = "nodejs";
const headers = { "Cache-Control": "private, no-store" };
const types = new Set(["daily_summary", "weekly_summary", "calls", "appointments", "sales", "crm_pipeline", "agent_performance", "custom"]);
const frequencies = new Set(["daily", "weekly", "monthly"]);

function sameOrigin(request: Request) {
  const origin = request.headers.get("origin");
  if (origin) {
    try { return new URL(origin).origin === new URL(request.url).origin; }
    catch { return false; }
  }
  return request.headers.get("sec-fetch-site") !== "cross-site";
}

function validTimeZone(value: string) {
  try { new Intl.DateTimeFormat("en", { timeZone: value }); return true; }
  catch { return false; }
}

export async function GET() {
  const result = await tenant(async (client, workspaceId) => ({
    reports: (await client.query(
      "select * from public.report_runs where workspace_id=$1 order by created_at desc limit 50",
      [workspaceId],
    )).rows,
    schedules: (await client.query(
      "select * from public.report_schedules where workspace_id=$1 order by created_at desc",
      [workspaceId],
    )).rows,
  }));
  return result === null
    ? Response.json({ error: "Unauthorized" }, { status: 401, headers })
    : Response.json(result, { headers });
}

export async function POST(request: Request) {
  if (!sameOrigin(request)) {
    return Response.json({ error: "Cross-origin requests are not allowed." }, { status: 403, headers });
  }
  if (request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json") {
    return Response.json({ error: "Content-Type must be application/json." }, { status: 415, headers });
  }

  let body: any;
  try {
    const raw = await request.text();
    if (new TextEncoder().encode(raw).byteLength > 8000) {
      return Response.json({ error: "Request is too large." }, { status: 413, headers });
    }
    body = JSON.parse(raw);
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new Error("JSON object required");
  } catch {
    return Response.json({ error: "Invalid JSON body." }, { status: 400, headers });
  }

  const name = typeof body.name === "string" ? body.name.trim() : "";
  const type = typeof body.report_type === "string" ? body.report_type : "daily_summary";
  const frequency = typeof body.frequency === "string" ? body.frequency : "weekly";
  const timezone = typeof body.timezone === "string" ? body.timezone : "UTC";

  // Scheduled outbound delivery is deliberately unavailable until verified email/WhatsApp
  // delivery adapters, consent checks and per-channel delivery receipts are implemented.
  if (body.delivery_channel !== undefined && body.delivery_channel !== "dashboard") {
    return Response.json({
      error: "Scheduled email and WhatsApp delivery are not enabled yet. Dashboard reports are available now.",
      code: "REPORT_CHANNEL_NOT_AVAILABLE",
    }, { status: 422, headers });
  }

  if (!name || name.length > 120 || !types.has(type) || !frequencies.has(frequency) || !validTimeZone(timezone)) {
    return Response.json({ error: "Provide a report name, supported report type, frequency and valid IANA time zone." }, { status: 400, headers });
  }

  const result = await tenant(async (client, workspaceId) => {
    const member = await client.query(
      `select role from public.workspace_members
        where workspace_id=$1
          and user_id::text=current_setting('app.user_id',true)
          and status='active'
        limit 1`,
      [workspaceId],
    );
    if (!["owner", "admin"].includes(member.rows[0]?.role)) return { forbidden: true as const };

    const saved = await client.query(
      `insert into public.report_schedules
        (workspace_id,name,report_type,frequency,timezone,delivery_channel,destination,enabled,next_run_at,config)
       values (
        $1,$2,$3,$4,$5,'dashboard',null,true,
        CASE $4
          WHEN 'daily' THEN now()+interval '1 day'
          WHEN 'weekly' THEN now()+interval '7 days'
          ELSE now()+interval '1 month'
        END,
        '{}'::jsonb
       )
       returning *`,
      [workspaceId, name, type, frequency, timezone],
    );
    return { schedule: saved.rows[0] };
  });

  if (result === null) return Response.json({ error: "Unauthorized" }, { status: 401, headers });
  if ("forbidden" in result) {
    return Response.json({ error: "Only workspace owners and admins can schedule reports." }, { status: 403, headers });
  }
  return Response.json(result, { status: 201, headers });
}
