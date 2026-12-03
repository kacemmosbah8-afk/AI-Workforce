import { tenant } from "@/lib/tenant";
import { sendText } from "@/lib/whatsapp-send";
import { readJsonObject } from "@/lib/request-security";

export const runtime = "nodejs";
type Context = { params: Promise<{ id: string }> };
const privateHeaders = { "Cache-Control": "private, no-store" };
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export async function GET(_: Request, { params }: Context) {
  const { id } = await params;
  if (!uuid.test(id)) return Response.json({ error: "Invalid conversation ID." }, { status: 400, headers: privateHeaders });
  const result = await tenant(async (client, workspaceId) => {
    const conversation = await client.query(
      "select id from public.conversations where workspace_id=$1 and id=$2",
      [workspaceId, id],
    );
    if (!conversation.rows[0]) return { missing: true as const };
    const messages = await client.query(
      "select id,conversation_id,direction,sender_type,content,status,external_message_id,metadata,created_at from public.messages where workspace_id=$1 and conversation_id=$2 order by created_at asc limit 500",
      [workspaceId, id],
    );
    return { missing: false as const, messages: messages.rows };
  });
  if (result === null) return Response.json({ error: "Unauthorized" }, { status: 401, headers: privateHeaders });
  if (result.missing) return Response.json({ error: "Conversation not found." }, { status: 404, headers: privateHeaders });
  return Response.json({ messages: result.messages }, { headers: privateHeaders });
}

export async function POST(request: Request, { params }: Context) {
  const { id } = await params;
  if (!uuid.test(id)) return Response.json({ error: "Invalid conversation ID." }, { status: 400, headers: privateHeaders });
  if (request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json") {
    return Response.json({ error: "Content-Type must be application/json." }, { status: 415, headers: privateHeaders });
  }
  const origin = request.headers.get("origin");
  if (origin) {
    try {
      if (new URL(origin).origin !== new URL(request.url).origin) {
        return Response.json({ error: "Cross-origin requests are not allowed." }, { status: 403, headers: privateHeaders });
      }
    } catch {
      return Response.json({ error: "Invalid request origin." }, { status: 403, headers: privateHeaders });
    }
  } else if (request.headers.get("sec-fetch-site") === "cross-site") {
    return Response.json({ error: "Cross-origin requests are not allowed." }, { status: 403, headers: privateHeaders });
  }

  const body = await readJsonObject(request, 12_000);
  if (!body) return Response.json({ error: "Invalid JSON object or message request is too large." }, { status: 400, headers: privateHeaders });
  const content = typeof body.content === "string" ? body.content.trim() : "";
  if (!content || content.length > 4096) {
    return Response.json({ error: "Message must contain between 1 and 4,096 characters." }, { status: 400, headers: privateHeaders });
  }

  try {
    const result = await tenant(async (client, workspaceId) => {
      const conversation = await client.query(
        `select co.id,co.status,ca.channel
             from public.conversations co
             left join public.channel_accounts ca on ca.workspace_id=co.workspace_id and ca.id=co.channel_account_id
            where co.workspace_id=$1 and co.id=$2
            limit 1`,
        [workspaceId, id],
      );
      if (!conversation.rows[0]) return { missing: true as const };
      if (conversation.rows[0].channel === "webchat") {
        if (["closed","archived"].includes(conversation.rows[0].status)) return { missing:false as const, closed:true as const };
        const actor = await client.query("select current_setting('app.user_id',true)::uuid as user_id");
        const actorId = actor.rows[0]?.user_id;
        if (!actorId) return { missing:false as const, unsupported:true as const, channel:"webchat" };
        const inserted = await client.query(
          `insert into public.messages
            (workspace_id,conversation_id,direction,sender_type,content,status,metadata)
           values ($1,$2,'outbound','human',$3,'sent',jsonb_build_object('source','shared_inbox'))
           returning id,conversation_id,direction,sender_type,content,status,created_at`,
          [workspaceId,id,content],
        );
        await client.query(
          `update public.conversations
              set status='handed_off',assigned_user_id=$3,last_message_at=now(),updated_at=now()
            where workspace_id=$1 and id=$2`,
          [workspaceId,id,actorId],
        );
        const handoff = await client.query(
          `select id from public.handoffs
            where workspace_id=$1 and conversation_id=$2 and status in ('open','accepted')
            order by created_at desc limit 1 for update`,
          [workspaceId,id],
        );
        if (handoff.rows[0]) {
          await client.query(
            "update public.handoffs set assigned_user_id=$3,status='accepted' where workspace_id=$1 and id=$2",
            [workspaceId,handoff.rows[0].id,actorId],
          );
        } else {
          await client.query(
            "insert into public.handoffs(workspace_id,conversation_id,assigned_user_id,reason,status) values($1,$2,$3,'Human replied from the Live Chat inbox','accepted')",
            [workspaceId,id,actorId],
          );
        }
        return { missing:false as const,unsupported:false as const,message:inserted.rows[0] };
      }
      if (conversation.rows[0].channel !== "whatsapp") return { missing: false as const, unsupported: true as const, channel: conversation.rows[0].channel || "unknown" };
      const inserted = await client.query(
        `insert into public.messages
          (workspace_id,conversation_id,direction,sender_type,content,status)
         values ($1,$2,'outbound','human',$3,'queued')
         returning id,conversation_id,direction,sender_type,content,status,created_at`,
        [workspaceId, id, content],
      );
      const delivery = await sendText(client, workspaceId, id, content);
      if (delivery?.retryable) throw new Error("Temporary WhatsApp delivery failure.");
      const deliveryState = delivery?.ok ? "sent" : delivery?.ambiguous ? "unknown" : "failed";
      const saved = await client.query(
        `update public.messages set status=$1,external_message_id=$2,
           metadata=metadata || jsonb_build_object('provider_error_code',$3,'delivery_state',$4)
         where workspace_id=$5 and id=$6
         returning id,conversation_id,direction,sender_type,content,status,external_message_id,metadata,created_at`,
        [delivery?.ok ? "sent" : "failed", delivery?.id || null, delivery?.error_code || null, deliveryState, workspaceId, inserted.rows[0].id],
      );
      if (delivery?.ambiguous) {
        await client.query(
          "update public.conversations set status='handed_off',last_message_at=now(),updated_at=now() where workspace_id=$1 and id=$2",
          [workspaceId, id],
        );
        await client.query(
          `insert into public.handoffs(workspace_id,conversation_id,reason,status)
           select $1,$2,'WhatsApp provider accepted or may have accepted the message but returned no reliable confirmation; verify before resending','open'
           where not exists (
             select 1 from public.handoffs
              where workspace_id=$1 and conversation_id=$2 and status in ('open','accepted')
           )`,
          [workspaceId, id],
        );
      } else {
        await client.query(
          "update public.conversations set last_message_at=now(),updated_at=now() where workspace_id=$1 and id=$2",
          [workspaceId, id],
        );
      }
      return { missing: false as const, unsupported: false as const, ambiguous: Boolean(delivery?.ambiguous), message: saved.rows[0] };
    });

    if (result === null) return Response.json({ error: "Unauthorized" }, { status: 401, headers: privateHeaders });
    if (result.missing) return Response.json({ error: "Conversation not found." }, { status: 404, headers: privateHeaders });
    if (result.unsupported) return Response.json({ error: "Human replies for this channel are not available yet.", channel: result.channel }, { status: 409, headers: privateHeaders });
    if ("closed" in result && result.closed) return Response.json({ error: "This conversation is closed. Reopen it before replying." }, { status: 409, headers: privateHeaders });
    return Response.json({ message: result.message, ambiguous: "ambiguous" in result && result.ambiguous }, { status: result.message.status === "sent" ? 201 : 202, headers: privateHeaders });
  } catch {
    return Response.json({ error: "Could not send the reply. Please retry." }, { status: 502, headers: privateHeaders });
  }
}
