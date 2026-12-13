import { processAgentOrchestrationJobs } from "@/lib/agent-orchestration-worker";
import { dispatchWorkflowEventWorker } from "@/lib/workflow-event-wake";

export const runtime = "nodejs";
export const maxDuration = 60;
export const dynamic = "force-dynamic";

const headers = { "Cache-Control": "no-store" };

export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || request.headers.get("authorization") !== "Bearer " + secret) {
    return Response.json({ error: "Unauthorized" }, { status: 401, headers });
  }

  try {
    const summary = await processAgentOrchestrationJobs(2);
    // The agent worker commits business writes before returning its summary.
    if (summary.completed > 0) await dispatchWorkflowEventWorker();
    return Response.json({ ok: true, ...summary }, { headers });
  } catch {
    return Response.json({ error: "Could not process orchestration jobs." }, { status: 500, headers });
  }
}
