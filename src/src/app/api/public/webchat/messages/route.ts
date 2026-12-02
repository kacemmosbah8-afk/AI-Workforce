import { createHash } from "node:crypto";
import { pool } from "@/lib/db";
import { makeReply } from "@/lib/agent-runtime";

export const runtime = "nodejs";
export const maxDuration = 60;
export const dynamic = "force-dynamic";
const privateHeaders = { "Cache-Control": "no-store" };

function originOf(request: Request): string | null {
  const raw = request.headers.get("origin");
  if (!raw) return null;
  try {
    const url = new URL(raw);
    if (!["https:","http:"].includes(url.protocol) ||
        (url.protocol === "http:" && !["localhost","127.0.0.1"].includes(url.hostname)) ||
        url.origin !== raw) return null;
    return url.origin;
  } catch { return null; }
}
function cors(origin: string) {
  return {
    ...privateHeaders,
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization",
    "Access-Control-Max-Age": "600",
    "Vary": "Origin",
  };
}
function hash(value: string) { return createHash("sha256").update(value).digest("hex"); }
function keyHash(value: unknown): string | null {
  if (typeof value !== "string" || !/^aw_live_[A-Za-z0-9_-]{35,80}$/.test(value)) return null;
  return hash(value);
}
function visitorHash(request: Request): string | null {
  const token = request.headers.get("authorization")?.replace(/^Bearer\s+/i, "") || "";
  return /^[A-Za-z0-9_-]{40,60}$/.test(token) ? hash(token) : null;
}
function ipHash(request: Request, origin: string, salt: string) {
  const forwarded = request.headers.get("x-forwarded-for") || "";
  const ip = request.headers.get("x-real-ip") || forwarded.split(",").at(-1)?.trim() || "unknown";
  return hash(ip + "|" + origin + "|" + salt);
}
function rateLimited(error: unknown) {
  return !!error && typeof error === "object" && "code" in error && (error as {code?:string}).code === "P0001";
}

export async function OPTIONS(request: Request) {
  const origin = originOf(request);
  return origin ? new Response(null,{status:204,headers:cors(origin)}) : new Response(null,{status:403,headers:privateHeaders});
}

export async function GET(request: Request) {
  const origin=originOf(request);
  const tokenHash=visitorHash(request);
  if(!origin||!tokenHash) return Response.json({error:"Invalid chat session."},{status:401,headers:privateHeaders});
  const afterRaw=new URL(request.url).searchParams.get("after");
  const after=afterRaw?new Date(afterRaw):null;
  if(afterRaw&&(!after||!Number.isFinite(after.getTime()))) return Response.json({error:"Invalid message cursor."},{status:400,headers:cors(origin)});
  try {
    const result=await pool.query(
      "select * from public.read_public_webchat_messages($1,$2,$3,75)",
      [tokenHash,origin,after],
    );
    return Response.json({messages:result.rows},{headers:cors(origin)});
  } catch(error) {
    if(rateLimited(error))return Response.json({error:"You are refreshing the chat too quickly."},{status:429,headers:cors(origin)});
    return Response.json({error:"Could not load chat messages."},{status:503,headers:cors(origin)});
  }
}

export async function POST(request: Request) {
  const origin=originOf(request);
  const tokenHash=visitorHash(request);
  if(!origin||!tokenHash) return Response.json({error:"Invalid chat session."},{status:401,headers:privateHeaders});
  let body:any;
  try {
    const raw=await request.text();
    if(new TextEncoder().encode(raw).byteLength>6000) return Response.json({error:"Message is too large."},{status:413,headers:cors(origin)});
    body=JSON.parse(raw);
  } catch { return Response.json({error:"Invalid JSON body."},{status:400,headers:cors(origin)}); }
  const content=typeof body?.content==="string"?body.content.trim():"";
  const clientId=typeof body?.client_message_id==="string"?body.client_message_id:"";
  if(!content||content.length>4000||!/^[A-Za-z0-9_-]{8,100}$/.test(clientId)) {
    return Response.json({error:"Enter a message under 4,000 characters."},{status:400,headers:cors(origin)});
  }

  try {
    const accepted=await pool.query(
      "select * from public.append_public_webchat_message($1,$2,$3,$4,$5)",
      [tokenHash,origin,ipHash(request,origin,"public-webchat-messages"),content,clientId],
    );
    const event=accepted.rows[0];
    if(!event) return Response.json({error:"This chat session has expired. Please start a new chat."},{status:401,headers:cors(origin)});

    let replyStatus="queued";
    if(event.should_respond&&event.actor_user_id) {
      const client=await pool.connect();
      try {
        await client.query("BEGIN");
        await client.query(
          "select set_config('app.user_id',$1,true),set_config('app.workspace_id',$2,true)",
          [event.actor_user_id,event.workspace_id],
        );
        const queue=await client.query(
          `update public.webchat_reply_queue
              set status='processing',attempt_count=attempt_count+1,
                  locked_until=now()+interval '90 seconds',updated_at=now()
            where workspace_id=$1 and message_id=$2 and status='queued'
              and available_at<=now() and attempt_count<8
            returning id`,
          [event.workspace_id,event.message_id],
        );
        if(!queue.rows[0]) {
          await client.query("COMMIT");
          replyStatus="pending";
        } else {
          const state=await client.query(
            `select co.status,a.status as agent_status
               from public.conversations co
               join public.agents a on a.workspace_id=co.workspace_id and a.id=$3 and a.deleted_at is null
              where co.workspace_id=$1 and co.id=$2
              for update of co`,
            [event.workspace_id,event.conversation_id,event.agent_id],
          );
          if(!state.rows[0]||state.rows[0].status!=="open"||state.rows[0].agent_status!=="active") {
            await client.query(
              "update public.webchat_reply_queue set status='completed',locked_until=null,last_error='conversation_not_eligible',updated_at=now() where workspace_id=$1 and id=$2",
              [event.workspace_id,queue.rows[0].id],
            );
            await client.query("COMMIT");
            replyStatus="received";
          } else {
            const reply=await makeReply(client,event.workspace_id,event.agent_id,content,event.message_id,event.conversation_id,event.contact_id);
            if(reply) {
              await client.query(
                "insert into public.messages(workspace_id,conversation_id,direction,sender_type,content,status) values($1,$2,'outbound','agent',$3,'sent')",
                [event.workspace_id,event.conversation_id,reply],
              );
              await client.query("update public.conversations set last_message_at=now(),updated_at=now() where workspace_id=$1 and id=$2",[event.workspace_id,event.conversation_id]);
            }
            await client.query(
              "update public.webchat_reply_queue set status='completed',locked_until=null,last_error=null,updated_at=now() where workspace_id=$1 and id=$2",
              [event.workspace_id,queue.rows[0].id],
            );
            await client.query("COMMIT");
            replyStatus="responded";
          }
        }
      } catch {
        await client.query("ROLLBACK").catch(()=>undefined);
        replyStatus="pending";
      } finally { client.release(); }
    } else if(!event.should_respond) {
      replyStatus="received";
    }
    return Response.json({accepted:true,reply_status:replyStatus},{status:202,headers:cors(origin)});
  } catch(error) {
    if(rateLimited(error)) return Response.json({error:"You are sending messages too quickly. Please wait a moment."},{status:429,headers:cors(origin)});
    return Response.json({error:"We could not send your message. Please try again."},{status:503,headers:cors(origin)});
  }
}
