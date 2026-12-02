import { tenant } from "@/lib/tenant";

export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "private, no-store" };

export async function GET() {
  const result = await tenant(async (client, workspaceId) => {
    const members = await client.query(
      `select m.user_id,m.role,p.full_name,p.email,p.avatar_url
         from public.workspace_members m
         join public.profiles p on p.id=m.user_id
        where m.workspace_id=$1 and m.status='active'
        order by case m.role when 'owner' then 0 when 'admin' then 1 else 2 end,p.full_name nulls last,p.email
        limit 200`,
      [workspaceId],
    );
    return members.rows;
  });
  return result === null
    ? Response.json({ error: "Unauthorized" }, { status: 401, headers })
    : Response.json({ members: result }, { headers });
}
