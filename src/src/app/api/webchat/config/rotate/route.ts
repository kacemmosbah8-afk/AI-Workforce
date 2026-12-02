import { createHash, randomBytes } from "node:crypto";
import { tenant } from "@/lib/tenant";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "private, no-store" };

export async function POST(request: Request) {
  const origin = request.headers.get("origin");
  if (origin) {
    try { if (new URL(origin).origin !== new URL(request.url).origin) return Response.json({error:"Cross-origin request denied."},{status:403,headers}); }
    catch { return Response.json({error:"Invalid origin."},{status:403,headers}); }
  } else if (request.headers.get("sec-fetch-site") === "cross-site") {
    return Response.json({error:"Cross-origin request denied."},{status:403,headers});
  }

  const result = await tenant(async (client,workspaceId) => {
    const member = await client.query(
      "select role from public.workspace_members where workspace_id=$1 and user_id::text=current_setting('app.user_id',true) and status='active' limit 1",
      [workspaceId],
    );
    if (!["owner","admin","manager"].includes(member.rows[0]?.role || "")) return {forbidden:true as const};
    const publicKey = "aw_live_" + randomBytes(32).toString("base64url");
    const digest = createHash("sha256").update(publicKey).digest("hex");
    const prefix = publicKey.slice(0,16);
    const updated = await client.query(
      "update public.webchat_configs set public_key_hash=$2,public_key_prefix=$3,updated_at=now() where workspace_id=$1 returning id,is_enabled",
      [workspaceId,digest,prefix],
    );
    return updated.rows[0] ? {config:updated.rows[0],public_key:publicKey} : null;
  });
  if (result === null) return Response.json({error:"No Live Chat configuration exists."},{status:404,headers});
  if ("forbidden" in result) return Response.json({error:"Workspace manager access is required."},{status:403,headers});
  return Response.json(result,{headers});
}
