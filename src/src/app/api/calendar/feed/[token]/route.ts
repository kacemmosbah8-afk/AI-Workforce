import { createHash } from "node:crypto";
import { pool } from "@/lib/db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const headers = {
  "Cache-Control": "private, no-store",
  "Content-Type": "text/calendar; charset=utf-8",
  "Content-Disposition": 'inline; filename="ai-workforce-calendar.ics"',
  "X-Content-Type-Options": "nosniff",
};
type Context = { params: Promise<{ token: string }> };

function escapeIcs(value: unknown) {
  return String(value ?? "")
    .replace(/\\/g, "\\\\")
    .replace(/\r?\n/g, "\\n")
    .replace(/,/g, "\\,")
    .replace(/;/g, "\\;");
}
function icsDate(value: string | Date) {
  return new Date(value).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z");
}

export async function GET(_: Request, { params }: Context) {
  const { token } = await params;
  if (!/^[A-Za-z0-9_-]{43}$/.test(token)) return new Response("Not found", { status: 404, headers: { "Cache-Control": "no-store" } });
  const tokenHash = createHash("sha256").update(token).digest("hex");
  const client = await pool.connect();
  try {
    const resolved = await client.query("select * from public.resolve_calendar_feed_token($1)", [tokenHash]);
    const scope = resolved.rows[0];
    if (!scope) return new Response("Not found", { status: 404, headers: { "Cache-Control": "no-store" } });

    await client.query("begin");
    await client.query("select set_config('app.workspace_id',$1,true),set_config('app.user_id',$2,true)", [scope.workspace_id, scope.created_by]);
    const activeToken = await client.query(
      "update public.calendar_feed_tokens set last_accessed_at=now() where workspace_id=$1 and token_hash=$2 and revoked_at is null returning id",
      [scope.workspace_id, tokenHash],
    );
    if (!activeToken.rows[0]) {
      await client.query("rollback");
      return new Response("Not found", { status: 404, headers: { "Cache-Control": "no-store" } });
    }
    const events = await client.query(
      "select id,customer_name,service_name,starts_at,ends_at,status,updated_at from public.appointments where workspace_id=$1 and starts_at >= now()-interval '30 days' and starts_at < now()+interval '180 days' order by starts_at asc limit 1000",
      [scope.workspace_id],
    );
    await client.query("commit");

    const stamp = icsDate(new Date());
    const lines = [
      "BEGIN:VCALENDAR",
      "VERSION:2.0",
      "PRODID:-//AI Workforce//Appointments//EN",
      "CALSCALE:GREGORIAN",
      "METHOD:PUBLISH",
      "X-WR-CALNAME:AI Workforce appointments",
      "X-WR-TIMEZONE:UTC",
    ];
    for (const event of events.rows) {
      lines.push(
        "BEGIN:VEVENT",
        "UID:" + event.id + "@ai-workforce",
        "DTSTAMP:" + stamp,
        "DTSTART:" + icsDate(event.starts_at),
        "DTEND:" + icsDate(event.ends_at),
        "LAST-MODIFIED:" + icsDate(event.updated_at),
        "SEQUENCE:" + Math.max(0, Math.floor(new Date(event.updated_at).getTime() / 1000)),
        "SUMMARY:" + escapeIcs(event.service_name + " - " + event.customer_name),
        "STATUS:" + (["cancelled","no_show"].includes(event.status) ? "CANCELLED" : event.status === "pending" ? "TENTATIVE" : "CONFIRMED"),
        "END:VEVENT",
      );
    }
    lines.push("END:VCALENDAR");
    return new Response(lines.join("\r\n") + "\r\n", { status: 200, headers });
  } catch {
    await client.query("rollback").catch(() => undefined);
    return new Response("Calendar feed temporarily unavailable", { status: 503, headers: { "Cache-Control": "no-store" } });
  } finally {
    client.release();
  }
}
