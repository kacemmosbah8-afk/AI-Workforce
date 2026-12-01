import { tenant } from "@/lib/tenant";
import { assertPlanFeature } from "@/lib/usage";
export const runtime="nodejs";
export async function GET(req:Request){
 const url=new URL(req.url),limit=Math.min(100,Math.max(1,Number(url.searchParams.get("limit")||50)));
 const result=await tenant(async(c:any,w:string)=>(await c.query("select * from voice_calls where workspace_id=$1 order by created_at desc limit $2",[w,limit])).rows);
 return result===null?Response.json({error:"Unauthorized"},{status:401}):Response.json({calls:result});
}
export async function POST(req:Request){
 let b:any;try{b=await req.json()}catch{return Response.json({error:"Invalid JSON"},{status:400})}
 const to=String(b.to_number||"").trim(),agentId=String(b.agent_id||"").trim();
 if(!/^\+[1-9]\d{7,14}$/.test(to)||!agentId)return Response.json({error:"A valid E.164 destination and AI employee are required"},{status:400});
 let result:any;
 try {
 result=await tenant(async(c:any,w:string)=>{
  await assertPlanFeature(c,w,"voice");
  const agent=(await c.query("select id,settings from agents where workspace_id=$1 and id=$2 and deleted_at is null",[w,agentId])).rows[0];
  if(!agent)return {missing:true};
  const retellAgentId=agent.settings?.retell_agent_id,from=agent.settings?.retell_from_number;
  if(!process.env.RETELL_API_KEY||!retellAgentId||!from)return {notConfigured:true};
  const {Retell}=await import("retell-sdk");
  const client=new Retell({apiKey:process.env.RETELL_API_KEY});
  const call:any=await client.call.createPhoneCall({from_number:from,to_number:to,override_agent_id:retellAgentId});
  const saved=await c.query("insert into voice_calls(workspace_id,agent_id,provider,provider_call_id,direction,from_number,to_number,status,metadata) values($1,$2,'retell',$3,'outbound',$4,$5,'queued',$6::jsonb) returning *",[w,agentId,call.call_id,from,to,JSON.stringify({provider_status:call.call_status||null})]);
  return {call:saved.rows[0]};
 });
 } catch(error:any) {
  if(error?.code==="PLAN_FEATURE_REQUIRED")return Response.json({error:"Voice calling is not included in this workspace plan. Upgrade to enable it.",code:"PLAN_FEATURE_REQUIRED",feature:"voice"},{status:402});
  throw error;
 }
 if(result===null)return Response.json({error:"Unauthorized"},{status:401});
 if(result.missing)return Response.json({error:"AI employee not found"},{status:404});
 if(result.notConfigured)return Response.json({error:"Voice calling is not configured for this employee"},{status:503});
 return Response.json(result,{status:201});
}
