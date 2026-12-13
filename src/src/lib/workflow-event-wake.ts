import { after } from "next/server";

/**
 * Dispatch the durable workflow-event worker. Call only after the transaction
 * that created the business event has committed.
 */
export async function dispatchWorkflowEventWorker() {
  const secret = process.env.CRON_SECRET;
  // Always prefer this deployment's own host. A shared APP_URL can point a
  // Preview worker at Production (or vice versa), splitting writes and reads
  // across different databases/environments.
  const vercelHost = process.env.VERCEL_URL;
  const configuredBase = process.env.NEXT_PUBLIC_APP_URL || process.env.APP_BASE_URL;
  const base = vercelHost ? `https://${vercelHost}` : configuredBase;
  if (!secret || !base) return false;

  let endpoint: URL;
  try {
    endpoint = new URL("/api/cron/workflow-events", base);
    if (endpoint.protocol !== "https:" && endpoint.hostname !== "localhost") return false;
  } catch {
    return false;
  }

  try {
    const response = await fetch(endpoint, {
      method: "GET",
      headers: { Authorization: "Bearer " + secret },
      cache: "no-store",
      signal: AbortSignal.timeout(50_000),
    });
    if (!response.ok) {
      console.error("[workflow-event-wake] Worker returned HTTP", response.status);
      return false;
    }
    return true;
  } catch {
    // The durable queue remains available for the scheduled recovery worker.
    console.error("[workflow-event-wake] Could not wake workflow event worker.");
    return false;
  }
}

/** Defer a wake-up until the current business request has returned. */
export function wakeWorkflowEventWorker() {
  after(async () => {
    await dispatchWorkflowEventWorker();
  });
}
