import { randomUUID } from "node:crypto";
import { auth } from "@/lib/auth/server";
import { isPlatformOwner } from "@/lib/platform-owner";
import { getPlatformDatabasePool } from "@/lib/platform-db";
import { assertChannelLimit, PlanLimitError } from "@/lib/usage";
import { emailProvisioningReadiness, validateProvisionableAccount } from "@/lib/channel-provisioning";
import { instagramOAuthReadiness } from "@/lib/instagram-oauth";
import { isJsonRequest, isSameOriginRequest, readJsonObject } from "@/lib/request-security";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "private, no-store" };
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

async function platformOwner() {
  const { data } = await auth.getSession();
  const user = data?.user;
  return isPlatformOwner(user) ? user : null;
}

export async function GET() {
  const user = await platformOwner();
  if (!user) {
    const { data } = await auth.getSession();
    return Response.json({ error: "Platform owner access is required." }, { status: data?.user?.id ? 403 : 401, headers });
  }

  const platformPool = getPlatformDatabasePool();
  if (!platformPool) return Response.json({ error: "Platform administration database access is not configured." }, { status: 503, headers });

  const [workspaces, agents] = await Promise.all([
    platformPool.query(
      "select id,name,slug from public.workspaces where deleted_at is null order by created_at desc limit 200",
    ),
    platformPool.query(
      `select a.id,a.workspace_id,a.name,a.status,a.current_version_id
         from public.agents a
         join public.workspaces w on w.id=a.workspace_id and w.deleted_at is null
        where a.deleted_at is null
        order by a.created_at desc limit 1000`,
    ),
  ]);

  const email = emailProvisioningReadiness();
  const instagram = instagramOAuthReadiness();
  return Response.json({
    workspaces: workspaces.rows,
    agents: agents.rows,
    channels: {
      email: {
        configured: email.configured,
        missing: email.missing,
        note: "Email can be activated only after the platform owner verifies the sending domain and enables inbound receiving in Resend.",
      },
      instagram: {
        configured: instagram.configured,
        missing: instagram.missing,
        status: "authorization_required",
        note: "A workspace owner or admin authorizes the professional account through Instagram Business Login. It remains paused until app-level webhook approval and message delivery tests pass.",
      },
    },
  }, { headers });
}

export async function POST(request: Request) {
  if (!isSameOriginRequest(request)) return Response.json({ error: "Cross-origin requests are not allowed." }, { status: 403, headers });
  if (!isJsonRequest(request)) return Response.json({ error: "Content-Type must be application/json." }, { status: 415, headers });
  const body = await readJsonObject(request, 4_000);
  if (!body) return Response.json({ error: "Invalid JSON object or request is too large." }, { status: 400, headers });

  const allowed = ["workspace_id", "agent_id", "channel", "external_account_id", "display_name"];
  if (Object.keys(body).some((key) => !allowed.includes(key))) {
    return Response.json({ error: "Unexpected fields. Provider credentials must never be submitted to this endpoint." }, { status: 400, headers });
  }

  const user = await platformOwner();
  if (!user) {
    const { data } = await auth.getSession();
    return Response.json({ error: "Platform owner access is required." }, { status: data?.user?.id ? 403 : 401, headers });
  }

  const workspaceId = typeof body.workspace_id === "string" ? body.workspace_id.trim() : "";
  const agentId = typeof body.agent_id === "string" ? body.agent_id.trim() : "";
  const channel = body.channel === "email" || body.channel === "instagram" ? body.channel : null;
  const suppliedExternalAccountId = typeof body.external_account_id === "string"
    ? body.external_account_id.trim().toLowerCase()
    : "";
  const externalAccountId = channel === "instagram" ? "pending:" + randomUUID() : suppliedExternalAccountId;
  const displayName = typeof body.display_name === "string" ? body.display_name.trim().slice(0, 120) : "";

  if (!uuid.test(workspaceId) || !uuid.test(agentId) || !channel ||
      (channel === "instagram" && suppliedExternalAccountId.length > 0) ||
      !validateProvisionableAccount(channel, externalAccountId)) {
    return Response.json({ error: "Choose a valid workspace, employee and channel. Instagram account identity is collected securely during Meta authorization." }, { status: 400, headers });
  }

  let status: "connected" | "pending" = "pending";
  if (channel === "email") {
    const readiness = emailProvisioningReadiness();
    if (!readiness.configured) {
      return Response.json({
        error: "Platform email setup is incomplete. Verify the Resend sending and inbound domains before provisioning a workspace address.",
        missing: readiness.missing,
      }, { status: 503, headers });
    }
    if (externalAccountId.split("@")[1] !== readiness.senderDomain) {
      return Response.json({ error: "The workspace email address must use the platform's verified sending and inbound domain." }, { status: 400, headers });
    }
    status = "connected";
  }

  const platformPool = getPlatformDatabasePool();
  if (!platformPool) return Response.json({ error: "Platform administration database access is not configured." }, { status: 503, headers });

  const client = await platformPool.connect();
  try {
    await client.query("BEGIN");
    await client.query(
      "select pg_advisory_xact_lock(hashtextextended($1,0))",
      [workspaceId + ":channel-provisioning:" + agentId],
    );
    const target = await client.query(
      `select w.id as workspace_id,a.id as agent_id,a.current_version_id,a.name as agent_name
         from public.workspaces w
         join public.agents a on a.workspace_id=w.id
        where w.id=$1 and a.id=$2 and w.deleted_at is null and a.deleted_at is null
        limit 1`,
      [workspaceId, agentId],
    );
    if (!target.rows[0]) {
      await client.query("ROLLBACK");
      return Response.json({ error: "Workspace or AI employee not found." }, { status: 404, headers });
    }
    if (!target.rows[0].current_version_id) {
      await client.query("ROLLBACK");
      return Response.json({ error: "Save the AI employee's instructions before assigning a channel." }, { status: 409, headers });
    }

    await assertChannelLimit(client, workspaceId, channel, externalAccountId);
    const metadata = {
      provisioning_method: "platform_owner",
      provisioned_by: user.id,
      authorization_state: channel === "instagram" ? "awaiting_meta_authorization" : "platform_domain_verified",
      provider: channel === "email" ? "resend" : "meta",
    };
    const account = await client.query(
      `insert into public.channel_accounts
        (workspace_id,channel,display_name,external_account_id,status,credential_metadata,connected_at,updated_at)
       values($1,$2,$3,$4,$5,$6::jsonb,case when $5='connected' then now() else null end,now())
       on conflict(channel,external_account_id) do update
         set display_name=coalesce(nullif(excluded.display_name,''),public.channel_accounts.display_name),
             status=case when public.channel_accounts.status='connected'
                         then public.channel_accounts.status else excluded.status end,
             credential_metadata=public.channel_accounts.credential_metadata || excluded.credential_metadata,
             connected_at=case when public.channel_accounts.status='connected'
                               then public.channel_accounts.connected_at else excluded.connected_at end,
             updated_at=now()
         where public.channel_accounts.workspace_id=excluded.workspace_id
       returning id,status,display_name,external_account_id`,
      [workspaceId,channel,displayName || (channel === "email" ? externalAccountId : "Instagram professional account"),
       externalAccountId,status,JSON.stringify(metadata)],
    );
    if (!account.rows[0]) {
      await client.query("ROLLBACK");
      return Response.json({ error: "This provider account is already assigned to another workspace." }, { status: 409, headers });
    }

    const isConnected = account.rows[0].status === "connected";
    await client.query(
      `insert into public.agent_channels(workspace_id,agent_id,channel_account_id,is_enabled)
       values($1,$2,$3,$4)
       on conflict(workspace_id,agent_id,channel_account_id)
       do update set is_enabled=excluded.is_enabled`,
      [workspaceId,agentId,account.rows[0].id,isConnected],
    );
    await client.query(
      `insert into public.integrations(workspace_id,provider,status,external_account_id,config,connected_at)
       values($1,$2,$3,$4,$5::jsonb,case when $3='connected' then now() else null end)
       on conflict(workspace_id,provider,external_account_id) do update
         set status=excluded.status,config=excluded.config,
             connected_at=excluded.connected_at,updated_at=now()`,
      [workspaceId,channel,account.rows[0].status,externalAccountId,
       JSON.stringify({ channel_account_id: account.rows[0].id, authorization_state: metadata.authorization_state })],
    );
    await client.query(
      `insert into public.audit_logs(workspace_id,actor_user_id,action,resource_type,resource_id,metadata)
       values($1,$2,'platform_channel_provisioned','channel_account',$3,$4::jsonb)`,
      [workspaceId,user.id,account.rows[0].id,JSON.stringify({ channel, status: account.rows[0].status })],
    );
    await client.query("COMMIT");
    return Response.json({
      channel: {
        id: account.rows[0].id,
        channel,
        display_name: account.rows[0].display_name,
        external_account_id: account.rows[0].external_account_id,
        status: account.rows[0].status,
      },
      authorization_required: !isConnected,
    }, { status: 201, headers });
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    if (error instanceof PlanLimitError) {
      return Response.json({ error: error.message, code: error.code, limit: error.limit, used: error.used }, { status: 402, headers });
    }
    throw error;
  } finally {
    client.release();
  }
}
