import {tenant} from "@/lib/tenant";
import {S3Client,PutObjectCommand,DeleteObjectCommand} from "@aws-sdk/client-s3";
import {randomUUID} from "node:crypto";
export const runtime="nodejs";
export const maxDuration=60;
function storage(){
 const bucket=process.env.AIW_KNOWLEDGE_BUCKET||process.env.AWS_S3_BUCKET||process.env.S3_BUCKET||"aiw-knowledge";
 const region=process.env.AWS_REGION||"us-east-1";
 if(!bucket)return null;
 const endpoint=process.env.AWS_ENDPOINT_URL_S3||process.env.S3_ENDPOINT;
 const client=new S3Client({region, ...(endpoint?{endpoint,forcePathStyle:true}:{})});
 return {bucket,client};
}
function split(text:string){const clean=text.replace(/\s+/g," ").trim(),chunks:string[]=[];for(let i=0;i<clean.length;i+=1800){const part=clean.slice(i,i+1800).trim();if(part)chunks.push(part)}return chunks.slice(0,500)}
export async function GET(_:Request,{params}:{params:Promise<{id:string}>}){
 const {id}=await params;
 const result=await tenant(async(c:any,w:string)=>{
  const agent=await c.query("select id from agents where workspace_id=$1 and id=$2 and deleted_at is null",[w,id]);
  if(!agent.rows.length)return null;
  return (await c.query("select id,title,source_type,status,metadata,created_at,updated_at from agent_knowledge where workspace_id=$1 and agent_id=$2 order by created_at desc",[w,id])).rows;
 });
 return result===null?Response.json({error:"Agent not found or unauthorized"},{status:404}):Response.json({files:result});
}
export async function POST(req:Request,{params}:{params:Promise<{id:string}>}){
 const {id}=await params,store=storage();
 if(!store)return Response.json({error:"Private knowledge storage is not configured"},{status:503});
 let form:FormData;try{form=await req.formData()}catch{return Response.json({error:"Expected multipart form data"},{status:400})}
 const file=form.get("file");
 if(!(file instanceof File))return Response.json({error:"Choose a PDF file"},{status:400});
 if(file.type!=="application/pdf"&&!file.name.toLowerCase().endsWith(".pdf"))return Response.json({error:"Only PDF files are supported"},{status:415});
 if(file.size<1||file.size>10*1024*1024)return Response.json({error:"PDF must be smaller than 10 MB"},{status:413});
 const bytes=Buffer.from(await file.arrayBuffer());
 let extracted="";
 try{const mod:any=await import("pdf-parse");const parse=mod.default||mod;const parsed=await parse(bytes);extracted=String(parsed.text||"")}catch{return Response.json({error:"Could not read this PDF. Try another file."},{status:422})}
 const chunks=split(extracted);
 if(!chunks.length)return Response.json({error:"No readable text was found in this PDF"},{status:422});
 const result=await tenant(async(c:any,w:string)=>{
  const agent=await c.query("select id from agents where workspace_id=$1 and id=$2 and deleted_at is null",[w,id]);
  if(!agent.rows.length)return {missing:true};
  const key="workspaces/"+w+"/agents/"+id+"/"+randomUUID()+".pdf";
  await store.client.send(new PutObjectCommand({Bucket:store.bucket,Key:key,Body:bytes,ContentType:"application/pdf",Metadata:{"original-name":file.name.slice(0,180)}}));
  try{
   const saved=await c.query("insert into agent_knowledge(workspace_id,agent_id,source_type,title,storage_key,status,metadata) values($1,$2,'pdf',$3,$4,'processing',$5::jsonb) returning id",[w,id,file.name.slice(0,180),key,JSON.stringify({size_bytes:file.size,chunk_count:chunks.length})]);
   const knowledgeId=saved.rows[0].id;
   for(let i=0;i<chunks.length;i++)await c.query("insert into agent_knowledge_chunks(workspace_id,knowledge_id,chunk_index,content,token_count) values($1,$2,$3,$4,$5)",[w,knowledgeId,i,chunks[i],Math.ceil(chunks[i].length/4)]);
   await c.query("update agent_knowledge set status='ready',updated_at=now() where workspace_id=$1 and id=$2",[w,knowledgeId]);
   return {file:{id:knowledgeId,title:file.name,status:"ready",chunk_count:chunks.length}};
  }catch(e){await store.client.send(new DeleteObjectCommand({Bucket:store.bucket,Key:key}));throw e}
 });
 if(result===null)return Response.json({error:"Unauthorized"},{status:401});
 if(result.missing)return Response.json({error:"Agent not found"},{status:404});
 return Response.json(result,{status:201});
}
export async function DELETE(req:Request,{params}:{params:Promise<{id:string}>}){
 const {id}=await params,knowledgeId=new URL(req.url).searchParams.get("knowledge_id"),store=storage();
 if(!knowledgeId)return Response.json({error:"knowledge_id is required"},{status:400});
 const result=await tenant(async(c:any,w:string)=>{
  const row=await c.query("select id,storage_key from agent_knowledge where workspace_id=$1 and agent_id=$2 and id=$3",[w,id,knowledgeId]);
  if(!row.rows[0])return false;
  if(row.rows[0].storage_key&&store)await store.client.send(new DeleteObjectCommand({Bucket:store.bucket,Key:row.rows[0].storage_key}));
  await c.query("delete from agent_knowledge where workspace_id=$1 and agent_id=$2 and id=$3",[w,id,knowledgeId]);
  return true;
 });
 return result===null?Response.json({error:"Unauthorized"},{status:401}):!result?Response.json({error:"File not found"},{status:404}):Response.json({deleted:true});
}
