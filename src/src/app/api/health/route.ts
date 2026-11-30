import { pool } from "@/lib/db";
export const runtime="nodejs";
export async function GET(){
  const checks:any={application:"ok",database:"unknown",ai_gateway:Boolean(process.env.NEON_AI_GATEWAY_TOKEN&&process.env.NEON_AI_GATEWAY_BASE_URL),retell:Boolean(process.env.RETELL_API_KEY),whatsapp:Boolean(process.env.WHATSAPP_VERIFY_TOKEN&&process.env.META_APP_SECRET)};
  try{await pool.query("select 1");checks.database="ok"}catch{checks.database="unavailable"}
  const healthy=checks.database==="ok";
  return Response.json({status:healthy?"ok":"degraded",checks,checked_at:new Date().toISOString()},{status:healthy?200:503});
}
