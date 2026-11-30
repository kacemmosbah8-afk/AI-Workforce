import { Pool, PoolClient } from "pg";
const globalForPg = globalThis as unknown as { pool?: Pool };
export const pool = globalForPg.pool ?? new Pool({ connectionString: process.env.DATABASE_URL, max: 5, idleTimeoutMillis: 10000, connectionTimeoutMillis: 10000 });
if (process.env.NODE_ENV !== "production") globalForPg.pool = pool;
export async function withWorkspace<T>(user: {id:string;email:string;name?:string|null}, fn:(client:PoolClient, workspaceId:string)=>Promise<T>):Promise<T>{
 const client=await pool.connect();
 try{
  await client.query("BEGIN");
  const boot=await client.query("select public.bootstrap_workspace($1::uuid,$2::text,$3::text) as id",[user.id,user.email,user.name??null]);
  const workspaceId=boot.rows[0].id as string;
  await client.query("select set_config('app.user_id',$1,true), set_config('app.workspace_id',$2,true)",[user.id,workspaceId]);
  const result=await fn(client,workspaceId);
  await client.query("COMMIT");
  return result;
 }catch(e){await client.query("ROLLBACK");throw e;}finally{client.release();}
}
