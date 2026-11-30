import { tenant } from "@/lib/tenant";

export const runtime = "nodejs";
const allowedTypes = ["sales","customer_support","reception","appointment_booking","operations","marketing","custom","whatsapp_sales"];

export async function GET() {
  const result = await tenant(async (client:any, workspaceId:string) => {
    const rows = await client.query(
      "select a.*,v.instructions,v.personality,v.model_name,v.temperature,v.max_output_tokens from agents a left join agent_versions v on v.workspace_id=a.workspace_id and v.id=a.current_version_id where a.workspace_id=$1 and a.deleted_at is null order by a.created_at desc",
      [workspaceId]
    );
    return rows.rows;
  });
  return result === null ? Response.json({error:"Unauthorized"},{status:401}) : Response.json({agents:result});
}

export async function POST(req:Request) {
  let body:any;
  try { body=await req.json(); } catch { return Response.json({error:"Invalid JSON"},{status:400}); }
  const name=String(body.name||"").trim();
  const type=String(body.agent_type||"custom");
  const description=String(body.description||"").trim();
  if(name.length<2||name.length>80) return Response.json({error:"Name must be 2–80 characters"},{status:400});
  if(!allowedTypes.includes(type)) return Response.json({error:"Unsupported employee role"},{status:400});\n  const temperature=Number(body.temperature??0.4),tokens=Number(body.max_output_tokens??300);\n  if(!Number.isFinite(temperature)||temperature<0||temperature>2||!Number.isInteger(tokens)||tokens<1||tokens>16000)return Response.json({error:"Invalid model settings"},{status:400});
  const result=await tenant(async(client:any,workspaceId:string)=>{
    const created=await client.query(
      "insert into agents(workspace_id,name,description,agent_type,status,settings) values($1,$2,$3,$4,'draft',$5::jsonb) returning *",
      [workspaceId,name,description||null,type,JSON.stringify(body.settings||{})]
    );
    const agent=created.rows[0];
    const version=await client.query(
      "insert into agent_versions(workspace_id,agent_id,version_number,instructions,personality,model_name,temperature,max_output_tokens,is_published) values($1,$2,1,$3,$4::jsonb,$5,$6,$7,false) returning id",
      [workspaceId,agent.id,String(body.instructions||""),JSON.stringify(body.personality||{}),String(body.model_name||"gpt-5-mini"),temperature,tokens]
    );
    await client.query("update agents set current_version_id=$3 where workspace_id=$1 and id=$2",[workspaceId,agent.id,version.rows[0].id]);
    return {...agent,current_version_id:version.rows[0].id};
  });
  return result===null?Response.json({error:"Unauthorized"},{status:401}):Response.json({agent:result},{status:201});
}
