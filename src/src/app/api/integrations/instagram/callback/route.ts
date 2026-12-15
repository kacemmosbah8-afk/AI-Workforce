import { auth } from "@/lib/auth/server";
import { tenant } from "@/lib/tenant";
import { seal } from "@/lib/crypto";
import { hashInstagramOAuthState, exchangeInstagramAuthorizationCode } from "@/lib/instagram-oauth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "no-store" };

function finish(request: Request, status: string) {
  const url = new URL("/workforce/integrations", request.url);
  url.searchParams.set("instagram", status);
  return new Response(null, { status: 302, headers: { ...headers, Location: url.toString() } });
}

export async function GET(request: Request) {
  const { data } = await auth.getSession();
  const user = data?.user;
  if (!user?.id) return finish(request, "session_required");

  const params = new URL(request.url).searchParams;
  const state = params.get("state") || "";
  const code = params.get("code") || "";
  const denied = Boolean(params.get("error"));
  if (!/^[A-Za-z0-9_-]{40,64}$/.test(state)) return finish(request, "invalid_state");

  let pending: { workspaceId: string; channelAccountId: string } | null = null;
  try {
    const consumed = await tenant(async (client, workspaceId) => {
      const member = await client.query(
        "select role from public.workspace_members where workspace_id=$1 and user_id=$2 and status='active' limit 1",
        [workspaceId,user.id],
      );
      if (!["owner","admin"].includes(member.rows[0]?.role)) return null;
      const result = await client.query(
        `update public.instagram_oauth_states
            set consumed_at=now()
          where workspace_id=$1 and user_id=$2 and state_hash=$3
            and consumed_at is null and expires_at>now()
          returning channel_account_id`,
        [workspaceId,user.id,hashInstagramOAuthState(state)],
      );
      return result.rows[0] ? { workspaceId, channelAccountId: result.rows[0].channel_account_id as string } : null;
    });
    pending = consumed;
  } catch {
    return finish(request, "state_verification_failed");
  }
  if (!pending) return finish(request, "state_expired_or_used");
  if (denied || !code) return finish(request, "authorization_cancelled");

  try {
    const result = await exchangeInstagramAuthorizationCode(code);
    const encrypted = seal(result.accessToken);
    const expiresAt = new Date(Date.now() + result.expiresIn * 1000);

    const stored = await tenant(async (client, workspaceId) => {
      if (workspaceId !== pending!.workspaceId) return false;
      const member = await client.query(
        "select role from public.workspace_members where workspace_id=$1 and user_id=$2 and status='active' limit 1",
        [workspaceId,user.id],
      );
      if (!["owner","admin"].includes(member.rows[0]?.role)) return false;

      const account = await client.query(
        `select id,external_account_id
           from public.channel_accounts
          where workspace_id=$1 and id=$2 and channel='instagram' and status='pending'
          limit 1
          for update`,
        [workspaceId,pending!.channelAccountId],
      );
      if (!account.rows[0]) return false;

      await client.query(
        `insert into public.channel_credentials
          (workspace_id,channel_account_id,encrypted_access_token,iv,auth_tag,key_version,expires_at,token_issued_at)
         values($1,$2,$3,$4,$5,1,$6,now())
         on conflict(workspace_id,channel_account_id) do update
           set encrypted_access_token=excluded.encrypted_access_token,
               iv=excluded.iv,auth_tag=excluded.auth_tag,key_version=1,
               expires_at=excluded.expires_at,token_issued_at=now(),refresh_lease_id=null,refresh_lease_expires_at=null,refresh_error=null,updated_at=now()`,
        [workspaceId,pending!.channelAccountId,encrypted.encrypted_access_token,encrypted.iv,encrypted.auth_tag,expiresAt],
      );

      const metadata = {
        provider: "instagram_business_login",
        authorization_state: "oauth_authorized_pending_activation",
        instagram_username: result.username,
        granted_scopes: ["instagram_business_basic","instagram_business_manage_messages"],
        authorized_at: new Date().toISOString(),
        token_expires_at: expiresAt.toISOString(),
        activation_blockers: ["webhook_app_review_and_subscription","staging_inbound_outbound_smoke_test"],
      };
      await client.query(
        `update public.channel_accounts
            set external_account_id=$3,display_name=$4,status='pending',
                connected_at=null,credential_metadata=coalesce(credential_metadata,'{}'::jsonb) || $5::jsonb,updated_at=now()
          where workspace_id=$1 and id=$2`,
        [workspaceId,pending!.channelAccountId,result.userId,"@" + result.username,JSON.stringify(metadata)],
      );
      await client.query(
        `update public.integrations
            set external_account_id=$3,status='pending',
                config=coalesce(config,'{}'::jsonb) || $4::jsonb,connected_at=null,updated_at=now()
          where workspace_id=$1 and provider='instagram' and config->>'channel_account_id'=$2`,
        [workspaceId,pending!.channelAccountId,result.userId,JSON.stringify({
          authorization_state: metadata.authorization_state,
          instagram_username: result.username,
          token_expires_at: expiresAt.toISOString(),
        })],
      );
      await client.query(
        "update public.agent_channels set is_enabled=false where workspace_id=$1 and channel_account_id=$2",
        [workspaceId,pending!.channelAccountId],
      );
      await client.query(
        `insert into public.audit_logs(workspace_id,actor_user_id,action,resource_type,resource_id,metadata)
         values($1,$2,'instagram_oauth_authorized','channel_account',$3,$4::jsonb)`,
        [workspaceId,user.id,pending!.channelAccountId,JSON.stringify({ username: result.username, status: "pending_activation" })],
      );
      return true;
    });
    if (!stored) return finish(request, "account_not_found");
    return finish(request, "authorized_pending_activation");
  } catch {
    return finish(request, "token_exchange_failed");
  }
}
