import { tenant } from "@/lib/tenant";

export const dynamic = "force-dynamic";

export async function GET() {
  const result = await tenant(async (client, workspaceId) => {
    const row = await client.query(
      `select
         w.id,w.name,w.slug,w.plan_key,w.timezone,
         m.role,
         p.full_name,p.email,p.avatar_url
       from public.workspaces w
       join public.workspace_members m
         on m.workspace_id=w.id
        and m.user_id::text=current_setting('app.user_id',true)
        and m.status='active'
       left join public.profiles p
         on p.id=m.user_id
       where w.id=$1 and w.deleted_at is null
       limit 1`,
      [workspaceId],
    );
    return row.rows[0] || null;
  });

  if (result === null) return Response.json({ error: "Unauthorized" }, { status: 401 });
  if (!result) return Response.json({ error: "Workspace not found" }, { status: 404 });
  return Response.json({ workspace: result }, { headers: { "Cache-Control": "private, no-store" } });
}
