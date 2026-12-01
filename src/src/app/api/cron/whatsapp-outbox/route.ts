import { dispatchWhatsAppOutbox } from "@/lib/whatsapp-outbox";
import { processDueWhatsAppWebhookEvents } from "@/lib/whatsapp-webhook-retries";

export const runtime = "nodejs";
export const maxDuration = 60;
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || request.headers.get("authorization") !== "Bearer " + secret) {
    return Response.json({ error: "Unauthorized" }, { status: 401, headers: { "Cache-Control": "no-store" } });
  }
  try {
    const [webhooks, outbox] = await Promise.all([
      processDueWhatsAppWebhookEvents(2),
      dispatchWhatsAppOutbox(2),
    ]);
    return Response.json({ ok: true, webhooks, outbox }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return Response.json({ error: "WhatsApp outbox dispatch failed." }, { status: 500, headers: { "Cache-Control": "no-store" } });
  }
}
