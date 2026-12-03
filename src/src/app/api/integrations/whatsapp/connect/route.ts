import { tenant } from "@/lib/tenant";
import { completeWhatsAppSignup, persistWhatsAppConnection } from "@/lib/whatsapp-connect";
import { assertChannelLimit, PlanLimitError } from "@/lib/usage";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const privateHeaders = { "Cache-Control": "private, no-store" };

function sameOrigin(request: Request) {
  const origin = request.headers.get("origin");
  if (origin) {
    try { return new URL(origin).origin === new URL(request.url).origin; }
    catch { return false; }
  }
  return request.headers.get("sec-fetch-site") !== "cross-site";
}

export async function POST(request: Request) {
  if (request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json") {
    return Response.json({ error: "Content-Type must be application/json." }, { status: 415, headers: privateHeaders });
  }
  if (!sameOrigin(request)) {
    return Response.json({ error: "Cross-origin requests are not allowed." }, { status: 403, headers: privateHeaders });
  }

  let body: unknown;
  try {
    const raw = await request.text();
    if (new TextEncoder().encode(raw).byteLength > 12000) {
      return Response.json({ error: "Request is too large." }, { status: 413, headers: privateHeaders });
    }
    body = JSON.parse(raw);
  } catch {
    return Response.json({ error: "Invalid JSON body." }, { status: 400, headers: privateHeaders });
  }

  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return Response.json({ error: "A JSON object is required." }, { status: 400, headers: privateHeaders });
  }
  const payload = body as Record<string, unknown>;
  const allowed = ["code", "phone_number_id", "waba_id", "business_id", "agent_id", "pin"];
  if (Object.keys(payload).some((key) => !allowed.includes(key))) {
    return Response.json({ error: "Unexpected request fields." }, { status: 400, headers: privateHeaders });
  }

  const code = typeof payload.code === "string" ? payload.code.trim() : "";
  const phoneNumberId = typeof payload.phone_number_id === "string" ? payload.phone_number_id.trim() : "";
  const wabaId = typeof payload.waba_id === "string" ? payload.waba_id.trim() : "";
  const businessId = typeof payload.business_id === "string" ? payload.business_id.trim() : "";
  const agentId = typeof payload.agent_id === "string" ? payload.agent_id.trim() : "";
  const pin = typeof payload.pin === "string" ? payload.pin.trim() : "";

  if (
    code.length < 10 || code.length > 4096 ||
    !/^\d{5,32}$/.test(phoneNumberId) ||
    !/^\d{5,32}$/.test(wabaId) ||
    !/^\d{5,32}$/.test(businessId) ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(agentId) ||
    !/^\d{6}$/.test(pin)
  ) {
    return Response.json({
      error: "Complete WhatsApp signup, choose an AI employee, and enter a six-digit phone security PIN.",
    }, { status: 400, headers: privateHeaders });
  }

  if (!process.env.META_APP_ID || !process.env.META_APP_SECRET ||
      !process.env.WHATSAPP_EMBEDDED_SIGNUP_CONFIG_ID || !process.env.APP_ENCRYPTION_KEY ||
      !process.env.WHATSAPP_VERIFY_TOKEN) {
    return Response.json({ error: "WhatsApp onboarding is not configured on the platform yet." }, { status: 503, headers: privateHeaders });
  }

  let preflight: any;
  try {
    preflight = await tenant(async (client, workspaceId) => {
    const member = await client.query(
      `select role from public.workspace_members
        where workspace_id=$1
          and user_id::text=current_setting('app.user_id',true)
          and status='active'
        limit 1`,
      [workspaceId],
    );
    if (!["owner", "admin"].includes(member.rows[0]?.role)) return { kind: "forbidden" as const };
    await assertChannelLimit(client, workspaceId, "whatsapp", phoneNumberId);
    const agent = await client.query(
      "select id,current_version_id from public.agents where workspace_id=$1 and id=$2 and deleted_at is null",
      [workspaceId, agentId],
    );
    if (!agent.rows[0]) return { kind: "missing" as const };
    if (!agent.rows[0].current_version_id) return { kind: "instructions" as const };
    return { kind: "ready" as const, workspaceId };
    });
  } catch (error) {
    if (error instanceof PlanLimitError) {
      return Response.json({ error: error.message, code: error.code, limit: error.limit, used: error.used }, { status: 402, headers: privateHeaders });
    }
    throw error;
  }

  if (preflight === null) return Response.json({ error: "Unauthorized" }, { status: 401, headers: privateHeaders });
  if (preflight.kind === "forbidden") return Response.json({ error: "Only workspace owners and admins can connect channels." }, { status: 403, headers: privateHeaders });
  if (preflight.kind === "missing") return Response.json({ error: "AI employee not found." }, { status: 404, headers: privateHeaders });
  if (preflight.kind === "instructions") return Response.json({ error: "Save the AI employee's instructions before connecting WhatsApp." }, { status: 409, headers: privateHeaders });

  try {
    // The exchange code expires quickly; exchange it immediately and only server-to-server.
    const connection = await completeWhatsAppSignup({
      code,
      phone_number_id: phoneNumberId,
      waba_id: wabaId,
      business_id: businessId,
      pin,
    });

    const saved = await tenant(async (client, workspaceId) => {
      if (workspaceId !== preflight.workspaceId) return { kind: "workspace_changed" as const };
      const member = await client.query(
        `select role from public.workspace_members
          where workspace_id=$1
            and user_id::text=current_setting('app.user_id',true)
            and status='active'
          limit 1`,
        [workspaceId],
      );
      if (!["owner", "admin"].includes(member.rows[0]?.role)) return { kind: "forbidden" as const };
      const channel = await persistWhatsAppConnection(client, workspaceId, agentId, connection);
      return { kind: "saved" as const, channel };
    });

    if (saved === null) return Response.json({ error: "Unauthorized" }, { status: 401, headers: privateHeaders });
    if (saved.kind === "workspace_changed") return Response.json({ error: "Workspace changed during signup. Please retry the connection." }, { status: 409, headers: privateHeaders });
    if (saved.kind === "forbidden") return Response.json({ error: "Only workspace owners and admins can connect channels." }, { status: 403, headers: privateHeaders });
    return Response.json({ channel: saved.channel }, { status: 201, headers: privateHeaders });
  } catch (error) {
    if (error instanceof PlanLimitError) {
      return Response.json({ error: error.message, code: error.code, limit: error.limit, used: error.used }, { status: 402, headers: privateHeaders });
    }
    const message = error instanceof Error ? error.message : "";
    const status = message.includes("not configured") ? 503 : 502;
    return Response.json({
      error: status === 503 ? message : "Meta could not complete WhatsApp onboarding. Check the business number and permissions, then try again.",
    }, { status, headers: privateHeaders });
  }
}
