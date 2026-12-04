import { GET as runWhatsAppOutbox } from "@/app/api/cron/whatsapp-outbox/route";
import { GET as runWorkflowEvents } from "@/app/api/cron/workflow-events/route";
import { GET as runScheduledWorkflows } from "@/app/api/cron/workflows/route";
import { GET as runWebchatReplies } from "@/app/api/cron/webchat-replies/route";
import { GET as runAgentOrchestration } from "@/app/api/cron/agent-orchestration/route";
import { GET as runBillingNotifications } from "@/app/api/cron/billing-notifications/route";
import { GET as runBillingNotificationEmails } from "@/app/api/cron/billing-notification-emails/route";

export const runtime = "nodejs";
export const maxDuration = 60;
export const dynamic = "force-dynamic";

const headers = { "Cache-Control": "no-store" };

const workers = [
  { name: "whatsapp_outbox", path: "/api/cron/whatsapp-outbox", run: runWhatsAppOutbox },
  { name: "workflow_events", path: "/api/cron/workflow-events", run: runWorkflowEvents },
  { name: "scheduled_workflows", path: "/api/cron/workflows", run: runScheduledWorkflows },
  { name: "webchat_replies", path: "/api/cron/webchat-replies", run: runWebchatReplies },
  { name: "agent_orchestration", path: "/api/cron/agent-orchestration", run: runAgentOrchestration },
  { name: "billing_notifications", path: "/api/cron/billing-notifications", run: runBillingNotifications },
  { name: "billing_notification_emails", path: "/api/cron/billing-notification-emails", run: runBillingNotificationEmails },
] as const;

export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || request.headers.get("authorization") !== "Bearer " + secret) {
    return Response.json({ error: "Unauthorized" }, { status: 401, headers });
  }

  const results = await Promise.all(workers.map(async (worker) => {
    try {
      const internalRequest = new Request("https://internal.ai-workforce.invalid" + worker.path, {
        method: "GET",
        headers: { authorization: "Bearer " + secret },
      });
      const response = await worker.run(internalRequest);
      const body = await response.json().catch(() => null);
      return {
        worker: worker.name,
        ok: response.ok,
        status: response.status,
        result: response.ok ? body : null,
      };
    } catch {
      return { worker: worker.name, ok: false, status: 500, result: null };
    }
  }));

  const failed = results.filter((result) => !result.ok).length;
  return Response.json({
    ok: failed === 0,
    processed_workers: results.length - failed,
    failed_workers: failed,
    results,
  }, { status: failed === 0 ? 200 : 503, headers });
}
