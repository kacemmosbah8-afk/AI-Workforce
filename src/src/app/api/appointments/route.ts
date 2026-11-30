import { tenant } from "@/lib/tenant";
export const runtime="nodejs";

export async function GET(req:Request) {
  const url=new URL(req.url),from=url.searchParams.get("from"),to=url.searchParams.get("to");
  const result=await tenant(async(c:any,w:string)=>{
    const values:any[]=[w];let where="workspace_id=$1";
    if(from){values.push(from);where+=" and ends_at >= $"+values.length;}
    if(to){values.push(to);where+=" and starts_at <= $"+values.length;}
    return (await c.query("select * from appointments where "+where+" order by starts_at asc limit 300",values)).rows;
  });
  return result===null?Response.json({error:"Unauthorized"},{status:401}):Response.json({appointments:result});
}

export async function POST(req:Request) {
  let b:any;try{b=await req.json()}catch{return Response.json({error:"Invalid JSON"},{status:400})}
  const customer=String(b.customer_name||"").trim(),service=String(b.service_name||"").trim();
  const start=new Date(b.starts_at),end=new Date(b.ends_at),status=String(b.status||"pending");\n  if(!["pending","confirmed","cancelled","completed","no_show"].includes(status))return Response.json({error:"Invalid appointment status"},{status:400});
  if(!customer||!service||!Number.isFinite(start.getTime())||!Number.isFinite(end.getTime())||end<=start)
    return Response.json({error:"Customer, service and a valid time range are required"},{status:400});
  const result=await tenant(async(c:any,w:string)=>{
    const conflict=await c.query("select id from appointments where workspace_id=$1 and status not in ('cancelled','no_show') and starts_at < $3 and ends_at > $2 limit 1",[w,start.toISOString(),end.toISOString()]);
    if(conflict.rows.length)return {conflict:true};
    const row=await c.query("insert into appointments(workspace_id,agent_id,customer_name,customer_phone,customer_email,service_name,starts_at,ends_at,timezone,status,source,notes) values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) returning *",
      [w,b.agent_id||null,customer,b.customer_phone||null,b.customer_email||null,service,start.toISOString(),end.toISOString(),String(b.timezone||"UTC"),status,String(b.source||"manual"),b.notes||null]);
    return {appointment:row.rows[0]};
  });
  if(result===null)return Response.json({error:"Unauthorized"},{status:401});
  if(result.conflict)return Response.json({error:"This time overlaps an existing appointment"},{status:409});
  return Response.json(result,{status:201});
}
