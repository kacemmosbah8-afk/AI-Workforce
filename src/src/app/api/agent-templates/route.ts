import { tenant } from "@/lib/tenant";
import { listAgentTemplates } from "@/lib/agent-templates";

export const runtime = "nodejs";

export async function GET() {
  const result = await tenant(async (_client, workspaceId) => ({ workspace_id: workspaceId, templates: listAgentTemplates() }));
  return result === null
    ? Response.json({ error: "Unauthorized" }, { status: 401 })
    : Response.json(result, { headers: { "Cache-Control": "private, max-age=300" } });
}
