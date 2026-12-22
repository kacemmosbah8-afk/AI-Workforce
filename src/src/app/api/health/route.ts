import { pool } from "@/lib/db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const headers = { "Cache-Control": "no-store" };

export async function GET() {
  try {
    await pool.query("select 1");
    return Response.json({ status: "ok", database: "ok" }, { headers });
  } catch {
    return Response.json(
      { status: "degraded", database: "unavailable" },
      { status: 503, headers },
    );
  }
}
