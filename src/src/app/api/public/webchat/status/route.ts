import { createHash } from "node:crypto";
import { pool } from "@/lib/db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const privateHeaders = { "Cache-Control": "no-store" };

function originOf(request:Request):string|null {
  const raw=request.headers.get("origin");
  if(!raw)return null;
  try {
    const url=new URL(raw);
    if(!["https:","http:"].includes(url.protocol)||(url.protocol==="http:"&&!["localhost","127.0.0.1"].includes(url.hostname))||url.origin!==raw)return null;
    return url.origin;
  } catch { return null; }
}
function cors(origin:string) {
  return {...privateHeaders,"Access-Control-Allow-Origin":origin,"Access-Control-Allow-Methods":"GET, OPTIONS","Access-Control-Allow-Headers":"Authorization","Access-Control-Max-Age":"600","Vary":"Origin"};
}
export async function OPTIONS(request:Request) {
  const origin=originOf(request);
  return origin?new Response(null,{status:204,headers:cors(origin)}):new Response(null,{status:403,headers:privateHeaders});
}
export async function GET(request:Request) {
  const origin=originOf(request);
  const token=request.headers.get("authorization")?.replace(/^Bearer\s+/i,"")||"";
  if(!origin||! /^[A-Za-z0-9_-]{40,60}$/.test(token))return Response.json({error:"Invalid chat session."},{status:401,headers:privateHeaders});
  const digest=createHash("sha256").update(token).digest("hex");
  try {
    const result=await pool.query("select * from public.get_public_webchat_status($1,$2)",[digest,origin]);
    if(!result.rows[0])return Response.json({error:"Chat session expired."},{status:401,headers:cors(origin)});
    return Response.json({status:result.rows[0].conversation_status,handoff_active:result.rows[0].handoff_active},{headers:cors(origin)});
  } catch(error) {
    if(error&&typeof error==="object"&&"code" in error&&(error as {code?:string}).code==="P0001")return Response.json({error:"Chat status is being requested too quickly."},{status:429,headers:cors(origin)});
    return Response.json({error:"Could not load chat status."},{status:503,headers:cors(origin)});
  }
}
