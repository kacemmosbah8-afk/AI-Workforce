import {tenant} from "@/lib/tenant";
import { assertKnowledgeStorageLimit, PlanLimitError } from "@/lib/usage";
export const runtime="nodejs";
function split(text:string){const clean=text.replace(/\s+/g," ").trim(),chunks:string[]=[];for(let i=0;i<clean.length;i+=1800){const part=clean.slice(i,i+1800).trim();if(part)chunks.push(part)}return chunks.slice(0,500)}
export async function GET(_:Request,{params}:{params:Promise<{id:string}>}){
 const {id}=await params;
 let result:any;
 try {
 result=await tenant(async(c:any,w:string)=>{
  await assertKnowledgeStorageLimit(c,w,sizeBytes);
  const agent=await c.query("select id from agents where workspace_id=$1 and id=$2 and deleted_at is null",[w,id]);
  if(!agent.rows.length)return null;
  return (await c.query("select k.id,k.source_type,k.title,k.source_url,k.status,k.metadata,k.created_at,k.updated_at,(select count(*)::int from agent_knowledge_chunks ch where ch.workspace_id=k.workspace_id and ch.knowledge_id=k.id) as chunk_count from agent_knowledge k where k.workspace_id=$1 and k.agent_id=$2 order by k.created_at desc",[w,id])).rows;
 });
 return result===null?Response.json({error:"Agent not found or unauthorized"},{status:404}):Response.json({knowledge:result});
}
export async function POST(req:Request,{params}:{params:Promise<{id:string}>}){
 const {id}=await params;let b:any;try{b=await req.json()}catch{return Response.json({error:"Invalid JSON"},{status:400})}
 const title=String(b.title||"").trim(),content=String(b.content||"").trim(),sourceType=String(b.source_type||"text"),sourceUrl=String(b.source_url||"").trim();
 if(!title||title.length>180||content.length<10||content.length>500000)return Response.json({error:"Provide a title and knowledge text between 10 and 500,000 characters"},{status:400});
 if(!["text","faq","website","product_catalog"].includes(sourceType))return Response.json({error:"Unsupported knowledge source type"},{status:400});
 if(sourceType==="website"&&sourceUrl&&!/^https?:\/\//i.test(sourceUrl))return Response.json({error:"Website URL must use HTTP or HTTPS"},{status:400});
 const chunks=split(content);if(!chunks.length)return Response.json({error:"No readable text found"},{status:400});
 const sizeBytes=Buffer.byteLength(content,"utf8");
 const result=await tenant(async(c:any,w:string)=>{
  const agent=await c.query("select id from agents where workspace_id=$1 and id=$2 and deleted_at is null",[w,id]);
  if(!agent.rows.length)return null;
  const saved=await c.query("insert into agent_knowledge(workspace_id,agent_id,source_type,title,source_url,status,metadata) values($1,$2,$3,$4,$5,'processing',$6::jsonb) returning id",[w,id,sourceType,title,sourceUrl||null,JSON.stringify({character_count:content.length,size_bytes:sizeBytes,chunk_count:chunks.length})]);
  const knowledgeId=saved.rows[0].id;
  for(let i=0;i<chunks.length;i++)await c.query("insert into agent_knowledge_chunks(workspace_id,knowledge_id,chunk_index,content,token_count) values($1,$2,$3,$4,$5)",[w,knowledgeId,i,chunks[i],Math.ceil(chunks[i].length/4)]);
  await c.query("update agent_knowledge set status='ready',updated_at=now() where workspace_id=$1 and id=$2",[w,knowledgeId]);
  return {id:knowledgeId,title,source_type:sourceType,status:"ready",chunk_count:chunks.length};
 });
 } catch(error) {
  if(error instanceof PlanLimitError)return Response.json({error:error.message,code:error.code,limit:error.limit,used:error.used},{status:402});
  throw error;
 }
 return result===null?Response.json({error:"Agent not found or unauthorized"},{status:404}):Response.json({knowledge:result},{status:201});
}
