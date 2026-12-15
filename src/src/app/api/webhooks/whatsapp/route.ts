import { createHmac, timingSafeEqual } from "node:crypto";
import { after } from "next/server";
import { pool } from "@/lib/db";
import { processDueWhatsAppWebhookEvents } from "@/lib/whatsapp-webhook-retries";
import { processAgentOrchestrationJobs } from "@/lib/agent-orchestration-worker";
import { dispatchWorkflowEventWorker } from "@/lib/workflow-event-wake";
import { ingestInstagramMessage } from "@/lib/instagram-inbound";

export const runtime = "nodejs";
export const maxDuration = 60;
const privateHeaders = { "Cache-Control": "no-store" };

function wakeOrchestrationWorker() {
  // Run the shared worker directly after Meta receives its fast acknowledgement.
  // This avoids a self-HTTP call (and deployment-protection/SSO interference).
  after(async () => {
    try {
      const summary = await processAgentOrchestrationJobs(1);
      // AI tool calls can create workflow events inside the orchestration transaction.
      // Wake the event worker only after that transaction has committed.
      if (summary.completed > 0) await dispatchWorkflowEventWorker();
    } catch {
      // Never turn a successfully persisted webhook into a Meta retry because
      // a background worker wake-up failed; the durable queue remains recoverable.
    }
  });
}

function validSignature(raw: string, signature: string, secret: string) {
  const expected = "sha256=" + createHmac("sha256", secret).update(raw).digest("hex");
  if (signature.length !== expected.length) return false;
  return timingSafeEqual(Buffer.from(signature), Buffer.from(expected));
}

export async function GET(request: Request) {
  const url = new URL(request.url);
  const mode = url.searchParams.get("hub.mode");
  const token = url.searchParams.get("hub.verify_token") || "";
  const challenge = url.searchParams.get("hub.challenge") || "";
  const expectedTokens = [process.env.WHATSAPP_VERIFY_TOKEN, process.env.INSTAGRAM_VERIFY_TOKEN]
    .map((value) => value?.trim() || "")
    .filter(Boolean);
  const validToken = expectedTokens.some((expected) =>
    token.length === expected.length && timingSafeEqual(Buffer.from(token), Buffer.from(expected))
  );
  if (mode !== "subscribe" || !validToken) {
    return new Response("Forbidden", { status: 403, headers: privateHeaders });
  }
  return new Response(challenge, { status: 200, headers: { ...privateHeaders, "Content-Type": "text/plain" } });
}

async function markInstagramMessageRead(accountId: string, senderId: string, providerMessageId: string, timestamp: unknown) {
  if (!accountId || !senderId || !providerMessageId || providerMessageId.length > 255) return;
  const eventTimestamp = /^\d+$/.test(String(timestamp || "")) ? Number(timestamp) : 0;
  await pool.query(
    `WITH matched AS (
       UPDATE public.messages m
          SET status='read',
              metadata=m.metadata || jsonb_build_object(
                'delivery_state','read',
                'instagram_read_at',CASE WHEN $4::bigint>0
                  THEN to_timestamp($4::double precision/1000)
                  ELSE clock_timestamp() END
              )
         FROM public.conversations c
         JOIN public.contacts ct
           ON ct.workspace_id=c.workspace_id AND ct.id=c.contact_id
         JOIN public.channel_accounts ca
           ON ca.workspace_id=c.workspace_id AND ca.id=c.channel_account_id
        WHERE c.workspace_id=m.workspace_id AND c.id=m.conversation_id
          AND ct.channel='instagram' AND ct.external_contact_id=$2
          AND ca.channel='instagram' AND ca.external_account_id=$1
          AND m.direction='outbound' AND m.external_message_id=$3
          AND m.status IN ('queued','sent','delivered','read','failed')
        RETURNING m.workspace_id,m.id,m.external_message_id
     )
     UPDATE public.whatsapp_outbox o
        SET status='sent',provider_message_id=coalesce(o.provider_message_id,matched.external_message_id),
            processing_started_at=NULL,processing_token=NULL,last_error_code=NULL,updated_at=clock_timestamp()
       FROM matched
      WHERE o.workspace_id=matched.workspace_id AND o.message_id=matched.id
        AND o.status IN ('queued','processing','sent','unknown','failed')`,
    [accountId,senderId,providerMessageId,eventTimestamp],
  );
}

async function processAccountUpdate(wabaId: string, value: any) {
  const event = String(value?.event || "");
  if (!wabaId || !event) return;
  const disconnected = ["ACCOUNT_DELETED", "PARTNER_REMOVED", "PARTNER_APP_UNINSTALLED", "ACCOUNT_OFFBOARDED"].includes(event);
  const restricted = ["ACCOUNT_RESTRICTION", "ACCOUNT_VIOLATION", "DISABLED_UPDATE"].includes(event);
  const reconnected = event === "ACCOUNT_RECONNECTED";
  const status = disconnected ? "disconnected" : restricted ? "error" : reconnected ? "connected" : null;
  if (!status) return;

  await pool.query(
    "select public.apply_whatsapp_account_status($1,$2,$3,$4)",
    [wabaId, status, event, value?.violation_info?.violation_type || value?.ban_info?.waba_ban_state || null],
  );
}

export async function POST(request: Request) {
  const declared = Number(request.headers.get("content-length") || 0);
  if (declared > 2_000_000) return Response.json({ error: "Payload too large." }, { status: 413, headers: privateHeaders });
  const raw = await request.text();
  if (new TextEncoder().encode(raw).byteLength > 2_000_000) {
    return Response.json({ error: "Payload too large." }, { status: 413, headers: privateHeaders });
  }

  let body: any;
  try { body = JSON.parse(raw); }
  catch { return Response.json({ error: "Invalid JSON payload." }, { status: 400, headers: privateHeaders }); }

  const secret = body?.object === "instagram"
    ? process.env.INSTAGRAM_APP_SECRET || process.env.META_APP_SECRET
    : process.env.META_APP_SECRET;
  if (!secret) return Response.json({ error: "Webhook is not configured." }, { status: 503, headers: privateHeaders });

  const signature = request.headers.get("x-hub-signature-256") || "";
  if (!validSignature(raw, signature, secret)) {
    return Response.json({ error: "Invalid webhook signature." }, { status: 401, headers: privateHeaders });
  }

  try {
    let queuedOrchestrationJobs = 0;
    for (const entry of body?.entry || []) {
      const wabaId = String(entry?.id || "");
      for (const change of entry?.changes || []) {
        const value = change?.value || {};
        if (change?.field === "account_update") {
          await processAccountUpdate(wabaId, value);
          continue;
        }
        if (change?.field !== "messages") continue;

        for (const providerStatus of value?.statuses || []) {
          const status = ["sent", "delivered", "read", "failed"].includes(providerStatus?.status)
            ? providerStatus.status
            : null;
          if (!status || typeof providerStatus?.id !== "string") continue;
          const providerTimestamp = /^\d+$/.test(String(providerStatus.timestamp || ""))
            ? Number(providerStatus.timestamp)
            : null;
          await pool.query(
            "select public.apply_whatsapp_delivery_status($1,$2,$3::jsonb,$4,$5)",
            [
              providerStatus.id,
              status,
              JSON.stringify(providerStatus.errors || []),
              providerTimestamp,
              typeof providerStatus.biz_opaque_callback_data === "string"
                ? providerStatus.biz_opaque_callback_data
                : null,
            ],
          );
        }

        const phoneNumberId = String(value?.metadata?.phone_number_id || "");
        for (const message of value?.messages || []) {
          if (!phoneNumberId || !message?.id) continue;
          const accepted = await pool.query(
            "select public.ingest_whatsapp_webhook($1,$2,$3,$4::jsonb) as result",
            [phoneNumberId, String(message.id), "message", JSON.stringify(value)],
          );
          if (!accepted.rows[0]?.result?.accepted) continue;

          // Claiming and retry state transitions are handled by tenant-safe database functions.
          // If another worker already owns the lease or the retry is not due, acknowledge safely.
          const processing = await processDueWhatsAppWebhookEvents(1, String(message.id));
          queuedOrchestrationJobs += processing.claimed;
        }
      }
      for (const event of entry?.messaging || []) {
        if (typeof event?.read?.mid === "string" && typeof event?.sender?.id === "string") {
          await markInstagramMessageRead(
            String(entry?.id || ""),
            event.sender.id,
            event.read.mid,
            event.timestamp,
          );
        }
        const accepted = await ingestInstagramMessage(String(entry?.id || ""), event);
        if (accepted) queuedOrchestrationJobs += 1;
      }
    }
    for (let index = 0; index < Math.min(queuedOrchestrationJobs, 3); index += 1) {
      wakeOrchestrationWorker();
    }
    return Response.json({ ok: true }, { headers: privateHeaders });
  } catch {
    // A non-2xx response asks Meta to retry; the event row remains retryable.
    return Response.json({ error: "Webhook processing failed." }, { status: 500, headers: privateHeaders });
  }
}
