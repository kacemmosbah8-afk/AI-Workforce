import { pool } from "@/lib/db";

export const runtime = "nodejs";
export const maxDuration = 30;
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || request.headers.get("authorization") !== "Bearer " + secret) {
    return Response.json({ error: "Unauthorized" }, { status: 401, headers: { "Cache-Control": "no-store" } });
  }
  try {
    const result = await pool.query<{ created: number }>(
      "select public.materialize_billing_notifications()::integer as created",
    );
    return Response.json(
      { ok: true, created: Number(result.rows[0]?.created || 0) },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch {
    return Response.json(
      { error: "Billing notification worker failed." },
      { status: 500, headers: { "Cache-Control": "no-store" } },
    );
  }
}
