import { tenant } from "@/lib/tenant";

export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "private, no-store" };

export async function GET() {
  const result = await tenant(async (client, workspaceId) => {
    const rows = await client.query(
      `select h.id,h.conversation_id,h.reason,h.status,h.assigned_user_id,h.created_at,h.resolved_at,
              co.status conversation_status,ct.name contact_name,ct.phone,a.name agent_name,
              p.full_name assigned_user_name,p.email assigned_user_email
         from public.handoffs h
         join public.conversations co on co.workspace_id=h.workspace_id and co.id=h.conversation_id
         join public.contacts ct on ct.workspace_id=co.workspace_id and ct.id=co.contact_id
         left join public.agents a on a.workspace_id=co.workspace_id and a.id=co.agent_id
         left join public.profiles p on p.id=h.assigned_user_id
        where h.workspace_id=$1
        order by case when h.status in ('open','accepted') then 0 else 1 end,h.created_at desc
        limit 200`,
      [workspaceId],
    );
    return rows.rows;
  });
  return result === null
    ? Response.json({ error: "Unauthorized" }, { status: 401, headers })
    : Response.json({ handoffs: result }, { headers });
}
