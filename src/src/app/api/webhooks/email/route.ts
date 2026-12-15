import { createHmac, timingSafeEqual } from "node:crypto";
import { after } from "next/server";
import { pool } from "@/lib/db";
import { ingestEmailMessage } from "@/lib/email-inbound";
import { processAgentOrchestrationJobs } from "@/lib/agent-orchestration-worker";

export const runtime = "nodejs";
export const maxDuration = 60;
export const dynamic = "force-dynamic";
const privateHeaders = { "Cache-Control": "no-store" };

function emailAddress(value: unknown) {
  if (typeof value !== "string") return "";
  const match = value.match(/<([^<>]+)>/);
  const candidate = (match?.[1] || value).trim().toLowerCase();
  return /^\S+@\S+\.\S+$/.test(candidate) ? candidate : "";
}

function verifySvix(raw: string, request: Request, secret: string) {
  const id = request.headers.get("svix-id") || "";
  const timestamp = request.headers.get("svix-timestamp") || "";
  const signatures = request.headers.get("svix-signature") || "";
  if (!/^msg_[A-Za-z0-9]+$/.test(id) || !/^\d{10,}$/.test(timestamp)) return false;
  const seconds = Number(timestamp);
  if (!Number.isSafeInteger(seconds) || Math.abs(Date.now()/1000-seconds)>300) return false;
  const encoded = secret.startsWith("whsec_") ? secret.slice(6) : secret;
  let key: Buffer;
  try { key=Buffer.from(encoded,"base64"); } catch { return false; }
  if (!key.length) return false;
  const expected=createHmac("sha256",key).update(id+"."+timestamp+"."+raw).digest();
  return signatures.split(" ").some((part)=>{
    const [version,value]=part.split(",",2);
    if(version!=="v1"||!value) return false;
    let supplied:Buffer;
    try{supplied=Buffer.from(value,"base64");}catch{return false;}
    return supplied.length===expected.length&&timingSafeEqual(supplied,expected);
  });
}

const outboundEmailEvents = new Set([
  "email.sent",
  "email.delivered",
  "email.delivery_delayed",
  "email.bounced",
  "email.complained",
  "email.opened",
  "email.clicked",
  "email.failed",
  "email.suppressed",
]);

export async function POST(request: Request) {
  const secret=process.env.RESEND_WEBHOOK_SECRET?.trim();
  if(!secret) return Response.json({error:"Email webhooks are not configured."},{status:503,headers:privateHeaders});
  const raw=await request.text();
  if(new TextEncoder().encode(raw).byteLength>1_000_000) return Response.json({error:"Payload too large."},{status:413,headers:privateHeaders});
  if(!verifySvix(raw,request,secret)) return Response.json({error:"Invalid webhook signature."},{status:401,headers:privateHeaders});
  let event:any;
  try{event=JSON.parse(raw);}catch{return Response.json({error:"Invalid JSON payload."},{status:400,headers:privateHeaders});}
  const svixEventId=request.headers.get("svix-id") || "";
  const data=event?.data||{};

  if(outboundEmailEvents.has(event?.type)) {
    const providerEmailId=typeof data.email_id==="string"?data.email_id:
      typeof data.id==="string"?data.id:"";
    if(!providerEmailId) return Response.json({error:"Missing provider email ID."},{status:400,headers:privateHeaders});
    const occurredAt=typeof event.created_at==="string"&&Number.isFinite(Date.parse(event.created_at))
      ? new Date(event.created_at).toISOString()
      : typeof data.created_at==="string"&&Number.isFinite(Date.parse(data.created_at))
        ? new Date(data.created_at).toISOString()
        : null;
    const correlationTag=Array.isArray(data.tags)
      ? data.tags.find((tag:any)=>tag?.name==="aiw_message_id"&&typeof tag.value==="string")?.value || null
      : null;
    const applied=await pool.query(
      "select public.apply_resend_email_event($1,$2,$3,$4::timestamptz,$5) as applied",
      [svixEventId,providerEmailId,event.type,occurredAt,correlationTag],
    );
    if(applied.rows[0]?.applied!==true) {
      return Response.json({error:"Email event could not be recorded."},{status:500,headers:privateHeaders});
    }
    return Response.json({ok:true,recorded:true},{headers:privateHeaders});
  }

  if(event?.type!=="email.received") return Response.json({ok:true,ignored:true},{headers:privateHeaders});
  const apiKey=process.env.RESEND_API_KEY?.trim();
  if(!apiKey) return Response.json({error:"Inbound email retrieval is not configured."},{status:503,headers:privateHeaders});

  try{
    const emailId=typeof data.email_id==="string"?data.email_id:typeof data.id==="string"?data.id:"";
    if(!emailId) return Response.json({error:"Missing inbound email ID."},{status:400,headers:privateHeaders});
    const response=await fetch("https://api.resend.com/emails/receiving/"+encodeURIComponent(emailId),{
      headers:{Authorization:"Bearer "+apiKey},
      cache:"no-store",
      signal:AbortSignal.timeout(15000),
    });
    if(!response.ok) throw new Error("Could not retrieve inbound email content.");
    const email:any=await response.json();
    const from=emailAddress(typeof email.from==="string"?email.from:data.from);
    const rawTos=Array.isArray(email.to)?email.to:Array.isArray(data.to)?data.to:[email.to||data.to].filter(Boolean);
    const tos=rawTos.map(emailAddress).filter(Boolean);
    const text=typeof email.text==="string"?email.text:typeof email.html==="string"?email.html.replace(/<[^>]*>/g," "):"";
    let queued=0;
    for(const to of tos){
      if(await ingestEmailMessage(to,from,String(email.subject||data.subject||""),text,emailId)) queued+=1;
    }
    if(queued>0){
      after(async()=>{
        try{await processAgentOrchestrationJobs(Math.min(queued,3));}catch{/* Durable job queue recovers on the next worker run. */}
      });
    }
    return Response.json({ok:true,queued},{headers:privateHeaders});
  }catch{
    return Response.json({error:"Inbound email processing failed."},{status:500,headers:privateHeaders});
  }
}
