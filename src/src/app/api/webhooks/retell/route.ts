import { pool } from "@/lib/db";
import { Retell } from "retell-sdk";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_BODY_BYTES = 2 * 1024 * 1024;
const supportedEvents = new Set(["call_started", "call_ended", "call_analyzed"]);

async function readBoundedBody(request: Request): Promise<string | null> {
  const declaredLength = Number(request.headers.get("content-length") || 0);
  if (declaredLength > MAX_BODY_BYTES || !request.body) return null;

  const reader = request.body.getReader();
  const chunks: Buffer[] = [];
  let size = 0;
  try {
    while (true) {
      const part = await reader.read();
      if (part.done) break;
      size += part.value.byteLength;
      if (size > MAX_BODY_BYTES) {
        await reader.cancel();
        return null;
      }
      chunks.push(Buffer.from(part.value));
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks).toString("utf8");
}

export async function POST(request: Request) {
  const apiKey = process.env.RETELL_API_KEY;
  const signature = request.headers.get("x-retell-signature");
  if (!apiKey || !signature) {
    return Response.json({ error: "Webhook is not configured." }, { status: 503 });
  }

  const match = /^v=(\d+),d=([a-f0-9]{64})$/i.exec(signature);
  const timestamp = match ? Number(match[1]) : 0;
  if (!timestamp || !Number.isSafeInteger(timestamp) || Math.abs(Date.now() - timestamp) > 5 * 60 * 1000) {
    return Response.json({ error: "Invalid or expired webhook signature." }, { status: 401 });
  }

  const rawBody = await readBoundedBody(request);
  if (rawBody === null) {
    return Response.json({ error: "Webhook body is missing or too large." }, { status: 413 });
  }

  let valid = false;
  try {
    valid = await Retell.verify(rawBody, apiKey, signature);
  } catch {
    valid = false;
  }
  if (!valid) return Response.json({ error: "Invalid webhook signature." }, { status: 401 });

  let payload: any;
  try {
    payload = JSON.parse(rawBody);
  } catch {
    return Response.json({ error: "Invalid webhook JSON." }, { status: 400 });
  }

  if (!payload || typeof payload !== "object" || typeof payload.event !== "string") {
    return Response.json({ error: "Invalid webhook payload." }, { status: 400 });
  }
  // Retell may emit other event types; acknowledge those we intentionally do not persist.
  if (!supportedEvents.has(payload.event)) return new Response(null, { status: 204 });
  if (!payload.call || typeof payload.call !== "object" || typeof payload.call.call_id !== "string") {
    return Response.json({ error: "Invalid call event payload." }, { status: 400 });
  }

  try {
    await pool.query("select public.ingest_retell_call_event($1::jsonb)", [JSON.stringify(payload)]);
    if (payload.event === "call_analyzed") {
      await pool.query(
        "select public.reconcile_voice_call_reservation($1)",
        [payload.call.call_id],
      );
    }
    return new Response(null, { status: 204 });
  } catch {
    // Non-2xx asks Retell to retry; the database function is idempotent per call and event type.
    return Response.json({ error: "Call event could not be persisted." }, { status: 500 });
  }
}

export async function GET() {
  return Response.json(
    { service: "retell-webhook", configured: Boolean(process.env.RETELL_API_KEY) },
    { headers: { "Cache-Control": "no-store" } },
  );
}
