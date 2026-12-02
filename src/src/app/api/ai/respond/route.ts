import { tenant } from "@/lib/tenant";
import { makeReply } from "@/lib/agent-runtime";

export const runtime = "nodejs";
export const maxDuration = 30;
const headers = { "Cache-Control": "private, no-store" };
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function sameOrigin(request: Request) {
  const origin = request.headers.get("origin");
  if (origin) {
    try { return new URL(origin).origin === new URL(request.url).origin; }
    catch { return false; }
  }
  return request.headers.get("sec-fetch-site") !== "cross-site";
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
    if (new TextEncoder().encode(raw).byteLength > 24_000) {
      return Response.json({ error: "Request is too large." }, { status: 413, headers });
    }
    body = JSON.parse(raw);
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new Error("JSON object required");
  } catch {
    return Response.json({ error: "Invalid JSON body." }, { status: 400, headers });
  }

  const agentId = typeof body.agentId === "string" ? body.agentId : "";
  const message = typeof body.message === "string" ? body.message.trim() : "";
  if (!uuid.test(agentId) || !message || message.length > 8000) {
    return Response.json({ error: "A valid employee ID and a message of 1–8,000 characters are required." }, { status: 400, headers });
  }

  try {
    const result = await tenant(async (client: any, workspaceId: string) => {
      const agent = await client.query(
        "select id from public.agents where workspace_id=$1 and id=$2 and deleted_at is null",
        [workspaceId, agentId],
      );
      if (!agent.rows[0]) return { missing: true as const };
      const reply = await makeReply(client, workspaceId, agentId, message);
      if (!reply) return { unavailable: true as const };
      return { reply };
    });

    if (result === null) return Response.json({ error: "Unauthorized" }, { status: 401, headers });
    if ("missing" in result) return Response.json({ error: "AI employee not found." }, { status: 404, headers });
    if ("unavailable" in result) return Response.json({ error: "The AI employee could not produce a response." }, { status: 502, headers });
    return Response.json(result, { headers });
  } catch {
    // Keep provider details and credentials out of customer-facing error responses.
    return Response.json({ error: "AI request failed. Please try again shortly." }, { status: 502, headers });
  }
}
