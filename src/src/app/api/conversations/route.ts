import { tenant } from "@/lib/tenant";

export const runtime = "nodejs";
const privateHeaders = { "Cache-Control": "private, no-store" };
const channels = new Set(["whatsapp", "instagram", "email", "webchat"]);
const statuses = new Set(["open", "pending", "handed_off", "closed", "archived"]);

export async function GET(request: Request) {
  const url = new URL(request.url);
  const search = (url.searchParams.get("q") || "").trim().slice(0, 120);
  const channel = (url.searchParams.get("channel") || "").trim();
  const status = (url.searchParams.get("status") || "").trim();
  if (channel && !channels.has(channel)) return Response.json({ error: "Unsupported channel filter." }, { status: 400, headers: privateHeaders });
  if (status && !statuses.has(status)) return Response.json({ error: "Unsupported conversation status filter." }, { status: 400, headers: privateHeaders });

  const result = await tenant(async (client: any, workspaceId: string) => {
    const actor = await client.query("select current_setting('app.user_id',true)::uuid as user_id");
    const rows = await client.query(
      `select co.id,co.status,co.agent_id,co.assigned_user_id,co.last_message_at,co.created_at,
              ct.name contact_name,ct.phone,ct.email,
              coalesce(ca.channel,ct.channel) channel,
              coalesce(ca.display_name,ca.phone_number) channel_name,
              a.name agent_name,assigned.full_name assigned_user_name,
              (select m.content from public.messages m
                where m.workspace_id=co.workspace_id and m.conversation_id=co.id
                order by m.created_at desc,m.id desc limit 1) last_message,
              (select m.created_at from public.messages m
                where m.workspace_id=co.workspace_id and m.conversation_id=co.id
                order by m.created_at desc,m.id desc limit 1) last_message_created_at
         from public.conversations co
         join public.contacts ct on ct.workspace_id=co.workspace_id and ct.id=co.contact_id
         left join public.channel_accounts ca on ca.workspace_id=co.workspace_id and ca.id=co.channel_account_id
         left join public.agents a on a.workspace_id=co.workspace_id and a.id=co.agent_id
         left join public.profiles assigned on assigned.id=co.assigned_user_id
        where co.workspace_id=$1
          and ($2::text='' or coalesce(ca.channel,ct.channel)=$2)
          and ($3::text='' or co.status=$3)
          and ($4::text='' or ct.name ilike '%'||$4||'%' or ct.phone ilike '%'||$4||'%' or ct.email ilike '%'||$4||'%' or exists (
            select 1 from public.messages sm where sm.workspace_id=co.workspace_id and sm.conversation_id=co.id and sm.content ilike '%'||$4||'%'
          ))
        order by coalesce(co.last_message_at,co.created_at) desc,co.id desc
        limit 200`,
      [workspaceId, channel, status, search],
    );
    return { conversations: rows.rows, current_user_id: actor.rows[0]?.user_id ?? null };
  });
  return result === null
    ? Response.json({ error: "Unauthorized" }, { status: 401, headers: privateHeaders })
    : Response.json(result, { headers: privateHeaders });
}
