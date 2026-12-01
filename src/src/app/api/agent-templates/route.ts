import { auth } from "@/lib/auth/server";
import { listAgentTemplates } from "@/lib/agent-templates";

export const runtime = "nodejs";

export async function GET() {
  const { data } = await auth.getSession();
  if (!data?.user?.id) return Response.json({ error: "Unauthorized" }, { status: 401 });
  return Response.json({ templates: listAgentTemplates() }, { headers: { "Cache-Control": "private, max-age=300" } });
}
