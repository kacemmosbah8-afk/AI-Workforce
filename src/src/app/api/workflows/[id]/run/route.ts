import { tenant } from "@/lib/tenant";
export const runtime="nodejs";
export async function POST(req:Request,{params}:{params:Promise<{id:string}>}){
 const {id}=await params;let input:any={};try{input=await req.json()}catch{}
 const result=await tenant(async(c:any,w:string)=>{
  const wf=(await c.query("select * from workflows where workspace_id=$1 and id=$2",[w,id])).rows[0];
  if(!wf)return {missing:true};
  if(!wf.enabled)return {disabled:true};
  const steps=Array.isArray(wf.definition?.steps)?wf.definition.steps:[];
  if(!steps.length)return {invalid:true};
  const run=(await c.query("insert into workflow_runs(workspace_id,workflow_id,status,input,started_at) values($1,$2,'running',$3::jsonb,now()) returning id",[w,id,JSON.stringify(input)])).rows[0];
  const output:any[]=[];
  try{
   for(const step of steps){
    if(step.type==="create_task"){
     const title=String(step.title||"").trim();if(!title)throw Error("Task step has no title");
     const row=await c.query("insert into business_tasks(workspace_id,title,description,priority,source,due_at) values($1,$2,$3,$4,'workflow',$5) returning id,title,status",[w,title,step.description||null,["low","normal","high","urgent"].includes(step.priority)?step.priority:"normal",step.due_at||null]);
     output.push({type:step.type,...row.rows[0]});
    }else if(step.type==="create_appointment"){
     const start=new Date(step.starts_at),end=new Date(step.ends_at);
     if(!step.customer_name||!step.service_name||!Number.isFinite(start.getTime())||!Number.isFinite(end.getTime())||end<=start)throw Error("Invalid appointment step");
     const overlap=await c.query("select id from appointments where workspace_id=$1 and status not in ('cancelled','no_show') and starts_at<$3 and ends_at>$2 limit 1",[w,start,end]);
     if(overlap.rows.length)throw Error("Appointment conflicts with an existing booking");
     const row=await c.query("insert into appointments(workspace_id,customer_name,customer_phone,service_name,starts_at,ends_at,timezone,status,source) values($1,$2,$3,$4,$5,$6,$7,'pending','workflow') returning id,customer_name,service_name,starts_at,ends_at,status",[w,step.customer_name,step.customer_phone||null,step.service_name,start,end,step.timezone||"UTC"]);
     output.push({type:step.type,...row.rows[0]});
    }else throw Error("Unsupported workflow step");
   }
   await c.query("update workflow_runs set status='completed',output=$3::jsonb,finished_at=now() where workspace_id=$1 and id=$2",[w,run.id,JSON.stringify(output)]);
   return {run_id:run.id,status:"completed",output};
  }catch(e:any){
   await c.query("update workflow_runs set status='failed',error=$3,output=$4::jsonb,finished_at=now() where workspace_id=$1 and id=$2",[w,run.id,String(e?.message||"Workflow failed"),JSON.stringify(output)]);
   return {run_id:run.id,status:"failed",error:String(e?.message||"Workflow failed"),output};
  }
 });
 if(result===null)return Response.json({error:"Unauthorized"},{status:401});
 if(result.missing)return Response.json({error:"Workflow not found"},{status:404});
 if(result.disabled)return Response.json({error:"Workflow is disabled"},{status:409});
 if(result.invalid)return Response.json({error:"Workflow has no steps"},{status:400});
 return Response.json(result,{status:result.status==="failed"?422:200});
}
