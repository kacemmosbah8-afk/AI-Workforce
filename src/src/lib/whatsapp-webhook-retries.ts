import { pool } from "@/lib/db";
import { inbound } from "@/lib/whatsapp-inbound";

type ClaimedWebhook = {
  event_id: string;
  external_event_id: string;
  workspace_id: string;
  owner_user_id: string;
  payload: Record<string, any>;
  attempt_count: number;
  processing_token: string;
};

type RetrySummary = {
  claimed: number;
  processed: number;
  ignored: number;
  failed: number;
};

async function finish(
  eventId: string,
  processingToken: string,
  outcome: "processed" | "ignored" | "failed",
  error?: string,
) {
  const result = await pool.query(
    "select public.finish_whatsapp_webhook_event($1,$2::uuid,$3,$4) as finished",
    [eventId, processingToken, outcome, error || null],
  );
  return result.rows[0]?.finished === true;
}

/**
 * Retries signed WhatsApp events already durably accepted by the webhook.
 * Claiming and completion are security-definer DB operations; each claim
 * carries a fencing token so an expired worker cannot finish a newer lease.
 */
export async function processDueWhatsAppWebhookEvents(
  limit = 2,
  externalEventId: string | null = null,
): Promise<RetrySummary> {
  const result = await pool.query(
    "select * from public.claim_whatsapp_webhook_events($1,$2)",
    [limit, externalEventId],
  );
  const events = result.rows as ClaimedWebhook[];
  const summary: RetrySummary = { claimed: events.length, processed: 0, ignored: 0, failed: 0 };

  for (const event of events) {
    const value = event.payload || {};
    const message = Array.isArray(value.messages)
      ? value.messages.find((candidate: any) => String(candidate?.id || "") === event.external_event_id)
      : null;

    if (!message || typeof message?.text?.body !== "string" || !message.text.body.trim()) {
      if (await finish(event.event_id, event.processing_token, "ignored")) summary.ignored += 1;
      else summary.failed += 1;
      continue;
    }

    try {
      await inbound(value, message);
      if (await finish(event.event_id, event.processing_token, "processed")) summary.processed += 1;
      else summary.failed += 1;
    } catch {
      await finish(event.event_id, event.processing_token, "failed", "Inbound processing failed").catch(() => false);
      summary.failed += 1;
    }
  }

  return summary;
}
