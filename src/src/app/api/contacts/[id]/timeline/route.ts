import { tenant } from "@/lib/tenant";

export const runtime = "nodejs";
const headers = { "Cache-Control": "private, no-store" };
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

type Context = { params: Promise<{ id: string }> };

export async function GET(_: Request, { params }: Context) {
  const { id } = await params;
  if (!uuid.test(id)) return Response.json({ error: "Invalid contact ID." }, { status: 400, headers });

  const result = await tenant(async (client: any, workspaceId: string) => {
    const contact = await client.query(
      "select id,name,phone,email,channel,created_at,updated_at from public.contacts where workspace_id=$1 and id=$2 limit 1",
      [workspaceId, id],
    );
    if (!contact.rows[0]) return { missing: true as const };

    const [conversations, orders, deals] = await Promise.all([
      client.query(
        `select co.id,co.status,co.created_at,co.last_message_at,
                coalesce(ca.channel,ct.channel) channel,
                (select m.content from public.messages m
                  where m.workspace_id=co.workspace_id and m.conversation_id=co.id
                  order by m.created_at desc,m.id desc limit 1) last_message
           from public.conversations co
           join public.contacts ct on ct.workspace_id=co.workspace_id and ct.id=co.contact_id
           left join public.channel_accounts ca on ca.workspace_id=co.workspace_id and ca.id=co.channel_account_id
          where co.workspace_id=$1 and co.contact_id=$2
          order by coalesce(co.last_message_at,co.created_at) desc limit 100`,
        [workspaceId, id],
      ),
      client.query(
        `select id,status,created_at,updated_at
           from public.orders where workspace_id=$1 and contact_id=$2
          order by created_at desc limit 100`,
        [workspaceId, id],
      ),
      client.query(
        `select id,title,stage,amount,currency,created_at,updated_at
           from public.crm_deals where workspace_id=$1 and contact_id=$2
          order by updated_at desc limit 100`,
        [workspaceId,id],
      ),
    ]);

    const events = [
      ...conversations.rows.map((row: any) => ({
        id: "conversation:" + row.id,
        type: "conversation",
        occurred_at: row.last_message_at || row.created_at,
        title: "Conversation · " + (row.channel || "channel"),
        status: row.status,
        summary: row.last_message || null,
        record_id: row.id,
      })),
      ...orders.rows.map((row: any) => ({
        id: "order:" + row.id,
        type: "order",
        occurred_at: row.updated_at || row.created_at,
        title: "Order",
        status: row.status,
        summary: null,
        record_id: row.id,
      })),
      ...deals.rows.map((row: any) => ({
        id: "deal:" + row.id,
        type: "deal",
        occurred_at: row.updated_at || row.created_at,
        title: "Opportunity · " + row.title,
        status: row.stage,
        summary: Number(row.amount).toFixed(2) + " " + row.currency,
        record_id: row.id,
      })),
    ].sort((a, b) => new Date(b.occurred_at).getTime() - new Date(a.occurred_at).getTime());

    return { missing: false as const, contact: contact.rows[0], events: events.slice(0, 150) };
  });

  if (result === null) return Response.json({ error: "Unauthorized" }, { status: 401, headers });
  if (result.missing) return Response.json({ error: "Contact not found." }, { status: 404, headers });
  return Response.json(result, { headers });
}
