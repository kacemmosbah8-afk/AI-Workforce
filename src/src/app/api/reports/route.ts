import { tenant } from "@/lib/tenant";
export const runtime="nodejs";
const types=["daily_summary","weekly_summary","calls","appointments","sales","agent_performance","custom"];
export async function GET(){
 const result=await tenant(async(c:any,w:string)=>({
   reports:(await c.query("select * from report_runs where workspace_id=$1 order by created_at desc limit 50",[w])).rows,
   schedules:(await c.query("select * from report_schedules where workspace_id=$1 order by created_at desc",[w])).rows
 }));
 return result===null?Response.json({error:"Unauthorized"},{status:401}):Response.json(result);
}
export async function POST(req:Request){
 let b:any;try{b=await req.json()}catch{return Response.json({error:"Invalid JSON"},{status:400})}
 const name=String(b.name||"").trim(),type=String(b.report_type||"daily_summary"),frequency=String(b.frequency||"weekly"),timezone=String(b.timezone||"UTC"),channel=String(b.delivery_channel||"dashboard");
 if(!name||!types.includes(type)||!["daily","weekly","monthly"].includes(frequency)||!["dashboard","email","whatsapp"].includes(channel))return Response.json({error:"Invalid report schedule"},{status:400});
 if(channel!=="dashboard"&&!String(b.destination||"").trim())return Response.json({error:"A destination is required for this delivery channel"},{status:400});
 const result=await tenant(async(c:any,w:string)=>(await c.query("insert into report_schedules(workspace_id,name,report_type,frequency,timezone,delivery_channel,destination,enabled,next_run_at,config) values($1,$2,$3,$4,$5,$6,$7,true,case $4 when 'daily' then now()+interval '1 day' when 'weekly' then now()+interval '7 days' else now()+interval '1 month' end,$8::jsonb) returning *",[w,name,type,frequency,timezone,channel,b.destination||null,JSON.stringify(b.config||{})])).rows[0]);
 return result===null?Response.json({error:"Unauthorized"},{status:401}):Response.json({schedule:result},{status:201});
}
