import { tenant } from "@/lib/tenant";
import { getAgentReadiness } from "@/lib/agent-readiness";

export const runtime = "nodejs";
type Context = { params: Promise<{ id: string }> };

export async function GET(_: Request, { params }: Context) {
  const { id } = await params;
  const result = await tenant(async (client, workspaceId) => {
    const readiness = await getAgentReadiness(client, workspaceId, id);
    return { readiness };
  });
  if (result === null) return Response.json({ error: "Unauthorized" }, { status: 401 });
  if (!result.readiness) return Response.json({ error: "Employee not found" }, { status: 404 });
  return Response.json({ readiness: result.readiness }, { headers: { "Cache-Control": "private, no-store" } });
}
