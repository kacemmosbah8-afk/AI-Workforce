import { tenant } from "@/lib/tenant";
export const runtime="nodejs";
const valid=["daily_summary","weekly_summary","calls","appointments","sales","agent_performance","custom"];
export async function POST(req:Request){
 let b:any={};try{b=await req.json()}catch{}
 const type=String(b.report_type||"daily_summary");
 if(!valid.includes(type))return Response.json({error:"Unsupported report type"},{status:400});
 const result=await tenant(async(c:any,w:string)=>{
  const end=new Date(),start=new Date(end);
  start.setDate(start.getDate()-(type==="weekly_summary"?7:1));
  const [agents,calls,appointments,tasks,orders]=await Promise.all([
   c.query("select count(*)::int total,count(*) filter(where status='active')::int active from agents where workspace_id=$1 and deleted_at is null",[w]),
   c.query("select count(*)::int total,count(*) filter(where status='completed')::int completed,coalesce(sum(duration_seconds),0)::bigint duration_seconds from voice_calls where workspace_id=$1 and created_at between $2 and $3",[w,start,end]),
   c.query("select count(*)::int total,count(*) filter(where status='confirmed')::int confirmed from appointments where workspace_id=$1 and starts_at between $2 and $3",[w,start,end]),
   c.query("select count(*)::int total,count(*) filter(where status='completed')::int completed from business_tasks where workspace_id=$1 and created_at between $2 and $3",[w,start,end]),
   c.query("select count(*)::int total from orders where workspace_id=$1 and created_at between $2 and $3",[w,start,end])
  ]);
  const data={agents:agents.rows[0],calls:calls.rows[0],appointments:appointments.rows[0],tasks:tasks.rows[0],orders:orders.rows[0]};
  const saved=await c.query("insert into report_runs(workspace_id,report_type,period_start,period_end,status,report_data) values($1,$2,$3,$4,'completed',$5::jsonb) returning *",[w,type,start,end,JSON.stringify(data)]);
  return saved.rows[0];
 });
 return result===null?Response.json({error:"Unauthorized"},{status:401}):Response.json({report:result},{status:201});
}
