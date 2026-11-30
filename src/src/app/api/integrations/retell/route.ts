import {tenant} from "@/lib/tenant";
export const runtime="nodejs";
export async function GET(){
 const result=await tenant(async(c:any,w:string)=>({configured:Boolean(process.env.RETELL_API_KEY),employees:(await c.query("select id,name,settings->>'retell_agent_id' as retell_agent_id,settings->>'retell_from_number' as retell_from_number from agents where workspace_id=$1 and deleted_at is null order by created_at desc",[w])).rows}));
 return result===null?Response.json({error:"Unauthorized"},{status:401}):Response.json({provider:"retell",api_key_configured:result.configured,employees:result.employees});
}
export async function POST(req:Request){
 let b:any;try{b=await req.json()}catch{return Response.json({error:"Invalid JSON"},{status:400})}
 const id=String(b.agent_id||""),retellId=String(b.retell_agent_id||"").trim(),from=String(b.from_number||"").trim();
 if(!id||!retellId||!/^\+[1-9]\d{7,14}$/.test(from))return Response.json({error:"AI employee, Retell agent ID and a valid E.164 phone number are required"},{status:400});
 if(!process.env.RETELL_API_KEY)return Response.json({error:"Retell API key is not configured on the server"},{status:503});
 const result=await tenant(async(c:any,w:string)=>{
  const r=await c.query("update agents set settings=coalesce(settings,'{}'::jsonb)||$3::jsonb,updated_at=now() where workspace_id=$1 and id=$2 and deleted_at is null returning id,name,settings",[w,id,JSON.stringify({retell_agent_id:retellId,retell_from_number:from})]);
  return r.rows[0]||null;
 });
 return result===null?Response.json({error:"AI employee not found or unauthorized"},{status:404}):Response.json({employee:result,provider:"retell",configured:true});
}
