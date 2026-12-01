import { createHmac, timingSafeEqual } from "node:crypto";
import { pool } from "@/lib/db";
import { inbound } from "@/lib/whatsapp-inbound";

export const runtime = "nodejs";
export const maxDuration = 60;
const privateHeaders = { "Cache-Control": "no-store" };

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
  const expected = process.env.WHATSAPP_VERIFY_TOKEN || "";
  if (mode !== "subscribe" || !expected || token.length !== expected.length ||
      !timingSafeEqual(Buffer.from(token), Buffer.from(expected))) {
    return new Response("Forbidden", { status: 403, headers: privateHeaders });
  }
  return new Response(challenge, { status: 200, headers: { ...privateHeaders, "Content-Type": "text/plain" } });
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
    `update public.channel_accounts
        set status=$2,
            credential_metadata=credential_metadata || jsonb_build_object(
              'last_account_event',$3,
              'last_account_event_at',now(),
              'last_account_event_reason',$4
            ),
            updated_at=now()
      where channel='whatsapp' and credential_metadata->>'waba_id'=$1`,
    [wabaId, status, event, value?.violation_info?.violation_type || value?.ban_info?.waba_ban_state || null],
  );
  await pool.query(
    `update public.integrations
        set status=$2,
            config=config || jsonb_build_object('last_account_event',$3,'last_account_event_at',now()),
            updated_at=now()
      where provider='whatsapp' and config->>'waba_id'=$1`,
    [wabaId, status, event],
  );
}

export async function POST(request: Request) {
  const secret = process.env.META_APP_SECRET;
  if (!secret) return Response.json({ error: "Webhook is not configured." }, { status: 503, headers: privateHeaders });

  const declared = Number(request.headers.get("content-length") || 0);
  if (declared > 2_000_000) return Response.json({ error: "Payload too large." }, { status: 413, headers: privateHeaders });
  const raw = await request.text();
  if (new TextEncoder().encode(raw).byteLength > 2_000_000) {
    return Response.json({ error: "Payload too large." }, { status: 413, headers: privateHeaders });
  }

  const signature = request.headers.get("x-hub-signature-256") || "";
  if (!validSignature(raw, signature, secret)) {
    return Response.json({ error: "Invalid webhook signature." }, { status: 401, headers: privateHeaders });
  }

  let body: any;
  try { body = JSON.parse(raw); }
  catch { return Response.json({ error: "Invalid JSON payload." }, { status: 400, headers: privateHeaders }); }

  try {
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
          await pool.query(
            `update public.messages
                set status=$2,
                    metadata=metadata || jsonb_build_object(
                      'provider_status_at',now(),
                      'provider_errors',$3::jsonb
                    )
              where external_message_id=$1 and direction='outbound'`,
            [providerStatus.id, status, JSON.stringify(providerStatus.errors || [])],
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

          // A duplicate delivery may retry a previously failed event. Claiming is atomic.
          await pool.query(
            `update public.webhook_events
                set status=case when attempt_count>=5 then 'dead_letter' else 'failed' end,
                    processing_started_at=null,
                    last_error='Processing lease expired',
                    next_attempt_at=now()
              where provider='whatsapp' and status='processing'
                and processing_started_at < now()-interval '5 minutes'`,
          );
          const claimed = await pool.query(
            `update public.webhook_events
                set status='processing',
                    attempt_count=attempt_count+1,
                    processing_started_at=now(),
                    last_error=null
              where provider='whatsapp'
                and external_event_id=$1
                and status in ('received','failed')
                and attempt_count<5
                and next_attempt_at<=now()
              returning id,attempt_count`,
            [String(message.id)],
          );
          if (!claimed.rows[0]) {
            const state = await pool.query(
              "select status,attempt_count,next_attempt_at from public.webhook_events where provider='whatsapp' and external_event_id=$1 limit 1",
              [String(message.id)],
            );
            if (state.rows[0]?.status === "processing" ||
                (state.rows[0]?.status === "failed" && Number(state.rows[0]?.attempt_count || 0) < 5)) {
              throw new Error("WhatsApp event remains retryable.");
            }
            continue;
          }

          if (typeof message?.text?.body !== "string" || !message.text.body.trim()) {
            await pool.query(
              "update public.webhook_events set status='ignored',processed_at=now(),processing_started_at=null where id=$1 and status='processing'",
              [claimed.rows[0].id],
            );
            continue;
          }

          try {
            await inbound(value, message);
            await pool.query(
              "update public.webhook_events set status='processed',processed_at=now(),processing_started_at=null,last_error=null where id=$1 and status='processing'",
              [claimed.rows[0].id],
            );
          } catch (error) {
            await pool.query(
              `update public.webhook_events
                  set status=case when attempt_count>=5 then 'dead_letter' else 'failed' end,
                      processing_started_at=null,
                      last_error='Inbound processing failed',
                      next_attempt_at=now()+make_interval(mins => least(30, power(2,attempt_count)::int))
                where id=$1 and status='processing'`,
              [claimed.rows[0].id],
            );
            throw error;
          }
        }
      }
    }
    return Response.json({ ok: true }, { headers: privateHeaders });
  } catch {
    // A non-2xx response asks Meta to retry; the event row remains retryable.
    return Response.json({ error: "Webhook processing failed." }, { status: 500, headers: privateHeaders });
  }
}
