import { randomUUID } from "node:crypto";
import { auth } from "@/lib/auth/server";
import { tenant } from "@/lib/tenant";
import { createInstagramOAuthState, buildInstagramAuthorizationUrl, instagramOAuthReadiness } from "@/lib/instagram-oauth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "no-store" };
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}$/i;

export async function GET(request: Request) {
  const { data } = await auth.getSession();
  const user = data?.user;
  if (!user?.id) {
    return Response.redirect(new URL("/auth/sign-in?next=%2Fworkforce%2Fintegrations", request.url), 302);
  }

  const readiness = instagramOAuthReadiness();
  if (!readiness.configured) {
    return Response.redirect(new URL("/workforce/integrations?instagram=setup_required", request.url), 302);
  }

  const accountId = new URL(request.url).searchParams.get("accountId") || "";
  if (!uuid.test(accountId)) {
    return Response.redirect(new URL("/workforce/integrations?instagram=invalid_account", request.url), 302);
  }

  try {
    const result = await tenant(async (client, workspaceId) => {
      const member = await client.query(
        "select role from public.workspace_members where workspace_id=$1 and user_id=$2 and status='active' limit 1",
        [workspaceId,user.id],
      );
      if (!["owner","admin"].includes(member.rows[0]?.role)) return { error: "admin_required" as const };

      const account = await client.query(
        `select ca.id
           from public.channel_accounts ca
           join public.agent_channels ac
             on ac.workspace_id=ca.workspace_id and ac.channel_account_id=ca.id
          where ca.workspace_id=$1 and ca.id=$2 and ca.channel='instagram'
            and ca.status='pending'
            and ca.credential_metadata->>'authorization_state'='awaiting_meta_authorization'
          limit 1`,
        [workspaceId,accountId],
      );
      if (!account.rows[0]) return { error: "account_not_pending" as const };

      const { state, stateHash } = createInstagramOAuthState();
      await client.query(
        `insert into public.instagram_oauth_states
          (workspace_id,user_id,channel_account_id,state_hash,expires_at)
         values($1,$2,$3,$4,now()+interval '10 minutes')`,
        [workspaceId,user.id,accountId,stateHash],
      );
      return { url: buildInstagramAuthorizationUrl(state) };
    });

    if (!result) return Response.redirect(new URL("/auth/sign-in", request.url), 302);
    if ("error" in result) {
      const reason = result.error === "admin_required" ? "admin_required" : "account_not_pending";
      return Response.redirect(new URL("/workforce/integrations?instagram=" + reason, request.url), 302);
    }
    return Response.redirect(result.url, 302, { headers });
  } catch {
    return Response.redirect(new URL("/workforce/integrations?instagram=connect_failed", request.url), 302);
  }
}
