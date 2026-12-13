import { after } from "next/server";

/**
 * Wake the durable workflow-event worker after the current request has committed.
 * The daily Vercel Cron remains a recovery sweep; business events should not wait for it.
 */
export function wakeWorkflowEventWorker() {
  const secret = process.env.CRON_SECRET;
  const configuredBase = process.env.NEXT_PUBLIC_APP_URL || process.env.APP_BASE_URL;
  const vercelHost = process.env.VERCEL_URL;
  const base = configuredBase || (vercelHost ? `https://${vercelHost}` : null);

  if (!secret || !base) return;

  let endpoint: URL;
  try {
    endpoint = new URL("/api/cron/workflow-events", base);
    if (endpoint.protocol !== "https:" && endpoint.hostname !== "localhost") return;
  } catch {
    return;
  }

  after(async () => {
    try {
      const response = await fetch(endpoint, {
        method: "GET",
        headers: { Authorization: "Bearer " + secret },
        cache: "no-store",
        signal: AbortSignal.timeout(50_000),
      });
      if (!response.ok) {
        console.error("[workflow-event-wake] Worker returned HTTP", response.status);
      }
    } catch {
      // The durable queue remains available for the scheduled recovery worker.
      console.error("[workflow-event-wake] Could not wake workflow event worker.");
    }
  });
}
