import { tenant } from "@/lib/tenant";
import { after } from "next/server";
import { dispatchWhatsAppOutbox } from "@/lib/whatsapp-outbox";
import { readJsonObject } from "@/lib/request-security";

export const runtime = "nodejs";
export const maxDuration = 60;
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
      if (["closed","archived"].includes(conversation.rows[0].status)) return { missing:false as const, closed:true as const };
      if (!["whatsapp","instagram","email"].includes(conversation.rows[0].channel)) return { missing: false as const, unsupported: true as const, channel: conversation.rows[0].channel || "unknown" };
      const inserted = await client.query(
        `insert into public.messages
          (workspace_id,conversation_id,direction,sender_type,content,status)
         values ($1,$2,'outbound','human',$3,'queued')
         returning id,conversation_id,direction,sender_type,content,status,created_at`,
        [workspaceId, id, content],
      );
      await client.query(
        `insert into public.whatsapp_outbox(workspace_id,message_id,status)
         values($1,$2,'queued')
         on conflict(workspace_id,message_id) do nothing`,
        [workspaceId, inserted.rows[0].id],
      );
      await client.query(
        "update public.conversations set last_message_at=now(),updated_at=now() where workspace_id=$1 and id=$2",
        [workspaceId, id],
      );
      return { missing: false as const, unsupported: false as const, message: inserted.rows[0] };
    });

    if (result === null) return Response.json({ error: "Unauthorized" }, { status: 401, headers: privateHeaders });
    if (result.missing) return Response.json({ error: "Conversation not found." }, { status: 404, headers: privateHeaders });
    if (result.unsupported) return Response.json({ error: "Human replies for this channel are not available yet.", channel: result.channel }, { status: 409, headers: privateHeaders });
    if ("closed" in result && result.closed) return Response.json({ error: "This conversation is closed. Reopen it before replying." }, { status: 409, headers: privateHeaders });
    if (!("message" in result)) return Response.json({ error: "Could not queue the reply." }, { status: 500, headers: privateHeaders });
    const message = result.message;
    if (message.status === "queued" && message.id) {
      const messageId = message.id;
      after(async () => {
        try { await dispatchWhatsAppOutbox(1, messageId); } catch { /* Durable outbox cron will recover. */ }
      });
    }
    return Response.json({ message, queued: message.status === "queued" }, { status: message.status === "sent" ? 201 : 202, headers: privateHeaders });
  } catch {
    return Response.json({ error: "Could not send the reply. Please retry." }, { status: 502, headers: privateHeaders });
  }
}
