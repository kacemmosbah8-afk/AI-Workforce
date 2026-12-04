import { pool } from "@/lib/db";

export const runtime = "nodejs";
export const maxDuration = 30;
export const dynamic = "force-dynamic";

const headers = { "Cache-Control": "no-store" };

export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || request.headers.get("authorization") !== "Bearer " + secret) {
    return Response.json({ error: "Unauthorized" }, { status: 401, headers });
  }

  const apiKey = process.env.RESEND_API_KEY?.trim();
  const from = process.env.RESEND_FROM_EMAIL?.trim();
  if (!apiKey || !from) {
    return Response.json({ ok: true, skipped: true, reason: "verified_email_sender_not_configured" }, { headers });
  }

  try {
    const claimed = await pool.query<{
      notification_id: string;
      recipient_email: string;
      title: string;
      body: string;
      dedupe_key: string;
    }>("select * from public.claim_billing_notification_emails($1)", [20]);

    let sent = 0;
    let retried = 0;
    let failed = 0;

    for (const notice of claimed.rows) {
      try {
        const response = await fetch("https://api.resend.com/emails", {
          method: "POST",
          headers: {
            Authorization: "Bearer " + apiKey,
            "Content-Type": "application/json",
            "Idempotency-Key": "billing-notice:" + notice.dedupe_key,
          },
          body: JSON.stringify({
            from,
            to: [notice.recipient_email],
            subject: notice.title,
            text: notice.body + "\n\nManage your subscription: " +
              (process.env.APP_BASE_URL?.trim() || new URL(request.url).origin) + "/workforce/billing",
          }),
          cache: "no-store",
          signal: AbortSignal.timeout(12000),
        });

        if (response.ok) {
          const marked = await pool.query(
            "select public.complete_billing_notification_email($1) as completed",
            [notice.notification_id],
          );
          if (marked.rows[0]?.completed) sent += 1;
          else retried += 1;
        } else {
          const errorCode = response.status === 429 ? "resend_rate_limited" : "resend_rejected";
          const result = await pool.query(
            "select public.retry_billing_notification_email($1,$2) as status",
            [notice.notification_id, errorCode],
          );
          if (result.rows[0]?.status === "failed") failed += 1;
          else retried += 1;
        }
      } catch {
        const result = await pool.query(
          "select public.retry_billing_notification_email($1,$2) as status",
          [notice.notification_id, "resend_network_error"],
        ).catch(() => null);
        if (result?.rows[0]?.status === "failed") failed += 1;
        else retried += 1;
      }
    }

    return Response.json({ ok: true, claimed: claimed.rowCount || 0, sent, retried, failed }, { headers });
  } catch {
    return Response.json({ error: "Billing email delivery worker failed." }, { status: 500, headers });
  }
}
