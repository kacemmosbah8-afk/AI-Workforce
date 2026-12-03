import { pool } from "@/lib/db";
import { Retell } from "retell-sdk";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_BODY_BYTES = 256 * 1024;

async function readBody(request: Request): Promise<string | null> {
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
    return Response.json({ error: "Inbound voice webhook is not configured." }, { status: 503 });
  }

  const match = /^v=(\d+),d=([a-f0-9]{64})$/i.exec(signature);
  const timestamp = match ? Number(match[1]) : 0;
  if (!timestamp || !Number.isSafeInteger(timestamp) || Math.abs(Date.now() - timestamp) > 5 * 60 * 1000) {
    return Response.json({ error: "Invalid or expired webhook signature." }, { status: 401 });
  }

  const rawBody = await readBody(request);
  if (rawBody === null) return Response.json({ error: "Webhook body is missing or too large." }, { status: 413 });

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
  if (payload?.event !== "call_inbound" || !payload.call_inbound || typeof payload.call_inbound !== "object") {
    return Response.json({ error: "Invalid inbound call payload." }, { status: 400 });
  }

  try {
    const result = await pool.query(
      "select public.resolve_retell_inbound_call($1::jsonb) as response",
      [JSON.stringify(payload)],
    );
    return Response.json(result.rows[0]?.response ?? { call_inbound: { reject: true } }, {
      headers: { "Cache-Control": "no-store" },
    });
  } catch {
    // Retell retries non-2xx responses; routing is idempotent by call_id + event.
    return Response.json({ error: "Inbound call could not be routed." }, { status: 500 });
  }
}

export async function GET() {
  return Response.json(
    { service: "retell-inbound-webhook", configured: Boolean(process.env.RETELL_API_KEY) },
    { headers: { "Cache-Control": "no-store" } },
  );
}
