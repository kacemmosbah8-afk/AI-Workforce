import { createHash, randomBytes } from "node:crypto";
import { tenant } from "@/lib/tenant";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "private, no-store" };
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function normalizeOrigins(value: unknown): string[] | null {
  if (!Array.isArray(value) || value.length > 30) return null;
  const origins = new Set<string>();
  for (const raw of value) {
    if (typeof raw !== "string" || raw.length > 300) return null;
    try {
      const url = new URL(raw.includes("://") ? raw : "https://" + raw);
      if (!["https:", "http:"].includes(url.protocol) ||
          (url.protocol === "http:" && !["localhost", "127.0.0.1"].includes(url.hostname)) ||
          url.username || url.password || url.pathname !== "/" || url.search || url.hash) return null;
      origins.add(url.origin);
    } catch { return null; }
  }
  return [...origins];
}

function isSameOrigin(request: Request) {
  const origin = request.headers.get("origin");
  if (!origin) return false;
  try { return new URL(origin).origin === new URL(request.url).origin; }
  catch { return false; }
}

async function memberRole(client: any, workspaceId: string) {
  const result = await client.query(
    "select role from public.workspace_members where workspace_id=$1 and user_id::text=current_setting('app.user_id',true) and status='active' limit 1",
    [workspaceId],
  );
  return result.rows[0]?.role as string | undefined;
}

export async function GET() {
  const result = await tenant(async (client, workspaceId) => {
    const row = await client.query(
      `select c.id,c.agent_id,c.public_key_prefix,c.allowed_origins,c.display_name,
              c.welcome_message,c.accent_color,c.launcher_position,c.locale,c.is_enabled,
              a.name as agent_name,a.status as agent_status
         from public.webchat_configs c
         join public.agents a on a.workspace_id=c.workspace_id and a.id=c.agent_id
        where c.workspace_id=$1 limit 1`,
      [workspaceId],
    );
    return row.rows[0] || null;
  });
  if (result === null) return Response.json({ error: "Unauthorized" }, { status: 401, headers });
  return Response.json({ config: result }, { headers });
}

export async function POST(request: Request) {
  if (!isSameOrigin(request)) return Response.json({ error: "Cross-origin request denied." }, { status: 403, headers });
  let body: any;
  try {
    const raw = await request.text();
    if (new TextEncoder().encode(raw).byteLength > 8000) return Response.json({ error: "Request too large." }, { status: 413, headers });
    body = JSON.parse(raw);
  } catch { return Response.json({ error: "Invalid JSON body." }, { status: 400, headers }); }

  const agentId = typeof body?.agent_id === "string" ? body.agent_id : "";
  let platformOrigin = "";
  try { platformOrigin = new URL(request.url).origin; } catch { return Response.json({ error: "Invalid platform origin." }, { status: 400, headers }); }
  const submittedOrigins = Array.isArray(body?.allowed_origins) ? [...body.allowed_origins, platformOrigin] : body?.allowed_origins;
  const origins = normalizeOrigins(submittedOrigins);
  const displayName = typeof body?.display_name === "string" ? body.display_name.trim() : "Support";
  const welcome = typeof body?.welcome_message === "string" ? body.welcome_message.trim() : "Hi! How can we help?";
  const color = typeof body?.accent_color === "string" ? body.accent_color : "#315b4c";
  const position = body?.launcher_position === "left" ? "left" : "right";
  const locale = ["en","ar","fr","auto"].includes(body?.locale) ? body.locale : "auto";
  if (!uuid.test(agentId) || !origins || origins.length === 0 ||
      displayName.length < 1 || displayName.length > 60 ||
      welcome.length < 1 || welcome.length > 500 ||
      !/^#[0-9a-f]{6}$/i.test(color)) {
    return Response.json({ error: "Check the employee, allowed website origins, and widget appearance settings." }, { status: 400, headers });
  }

  const result = await tenant(async (client, workspaceId) => {
    const role = await memberRole(client, workspaceId);
    if (!["owner","admin","manager"].includes(role || "")) return { forbidden: true as const };
    const agent = await client.query(
      "select id,name,status from public.agents where workspace_id=$1 and id=$2 and deleted_at is null",
      [workspaceId, agentId],
    );
    if (!agent.rows[0]) return { missing: true as const };
    const existing = await client.query(
      "select id,channel_account_id from public.webchat_configs where workspace_id=$1 limit 1",
      [workspaceId],
    );
    if (existing.rows[0]) {
      const updated = await client.query(
        `update public.webchat_configs
            set agent_id=$2,allowed_origins=$3,display_name=$4,welcome_message=$5,
                accent_color=$6,launcher_position=$7,locale=$8,
                is_enabled=CASE WHEN $9='active' THEN is_enabled ELSE false END,updated_at=now()
          where workspace_id=$1
          returning id,agent_id,public_key_prefix,allowed_origins,display_name,welcome_message,
                    accent_color,launcher_position,locale,is_enabled`,
        [workspaceId,agentId,origins,displayName,welcome,color,position,locale,agent.rows[0].status],
      );
      await client.query(
        "update public.agent_channels set is_enabled=false where workspace_id=$1 and channel_account_id=$2 and agent_id<>$3",
        [workspaceId,existing.rows[0].channel_account_id,agentId],
      );
      await client.query(
        `insert into public.agent_channels(workspace_id,agent_id,channel_account_id,is_enabled,config)
         values($1,$2,$3,true,$4::jsonb)
         on conflict(workspace_id,agent_id,channel_account_id)
         do update set is_enabled=true,config=excluded.config`,
        [workspaceId,agentId,existing.rows[0].channel_account_id,JSON.stringify({source:"hosted_live_chat",webchat_config_id:updated.rows[0].id})],
      );
      return { config: updated.rows[0], public_key: null };
    }

    const publicKey = "aw_live_" + randomBytes(32).toString("base64url");
    const publicKeyHash = createHash("sha256").update(publicKey).digest("hex");
    const prefix = publicKey.slice(0, 16);
    const account = await client.query(
      `insert into public.channel_accounts
         (workspace_id,channel,display_name,external_account_id,status,credential_metadata)
       values($1,'webchat',$2,$3,'connected','{}'::jsonb)
       returning id`,
      [workspaceId,displayName,"webchat:"+workspaceId],
    );
    const created = await client.query(
      `insert into public.webchat_configs
         (workspace_id,channel_account_id,agent_id,public_key_hash,public_key_prefix,
          allowed_origins,display_name,welcome_message,accent_color,launcher_position,locale,is_enabled)
       values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,false)
       returning id,agent_id,public_key_prefix,allowed_origins,display_name,welcome_message,
                 accent_color,launcher_position,locale,is_enabled`,
      [workspaceId,account.rows[0].id,agentId,publicKeyHash,prefix,origins,displayName,welcome,color,position,locale],
    );
    await client.query(
      `insert into public.agent_channels(workspace_id,agent_id,channel_account_id,is_enabled,config)
       values($1,$2,$3,true,$4::jsonb)
       on conflict(workspace_id,agent_id,channel_account_id)
       do update set is_enabled=true,config=excluded.config`,
      [workspaceId,agentId,account.rows[0].id,JSON.stringify({source:"hosted_live_chat",webchat_config_id:created.rows[0].id})],
    );
    return { config: created.rows[0], public_key: publicKey };
  });

  if (result === null) return Response.json({ error: "Unauthorized" }, { status: 401, headers });
  if ("forbidden" in result) return Response.json({ error: "Workspace manager access is required." }, { status: 403, headers });
  if ("missing" in result) return Response.json({ error: "Choose an employee in this workspace." }, { status: 404, headers });
  return Response.json(result, { status: result.public_key ? 201 : 200, headers });
}

export async function PATCH(request: Request) {
  if (!isSameOrigin(request)) return Response.json({ error: "Cross-origin request denied." }, { status: 403, headers });
  let body: any;
  try {
    const raw = await request.text();
    if (new TextEncoder().encode(raw).byteLength > 2000) return Response.json({ error: "Request too large." }, { status: 413, headers });
    body = JSON.parse(raw);
  } catch { return Response.json({ error: "Invalid JSON body." }, { status: 400, headers }); }
  if (!body || typeof body !== "object" || Array.isArray(body) ||
      Object.keys(body).some((key) => key !== "is_enabled")) {
    return Response.json({ error: "Only the publish state can be changed here." }, { status: 400, headers });
  }
  if (typeof body.is_enabled !== "boolean") return Response.json({ error: "is_enabled must be boolean." }, { status: 400, headers });
  const result = await tenant(async (client, workspaceId) => {
    const role = await memberRole(client, workspaceId);
    if (!["owner","admin","manager"].includes(role || "")) return { forbidden: true as const };
    const existing = await client.query(
      "select id,agent_id from public.webchat_configs where workspace_id=$1 limit 1",
      [workspaceId],
    );
    if (!existing.rows[0]) return { missing:true as const };
    if (body.is_enabled) {
      const agent = await client.query(
        "select status from public.agents where workspace_id=$1 and id=$2 and deleted_at is null",
        [workspaceId,existing.rows[0].agent_id],
      );
      if (agent.rows[0]?.status !== "active") return { not_ready:true as const };
    }
    const updated = await client.query(
      "update public.webchat_configs set is_enabled=$2,updated_at=now() where workspace_id=$1 returning id,is_enabled",
      [workspaceId,body.is_enabled],
    );
    return updated.rows[0] ? {config:updated.rows[0]} : {missing:true as const};
  });
  if (result === null) return Response.json({ error: "Unauthorized" }, { status: 401, headers });
  if ("forbidden" in result) return Response.json({ error: "Workspace manager access is required." }, { status: 403, headers });
  if ("missing" in result) return Response.json({ error: "Create the Live Chat configuration first." }, { status: 404, headers });
  if ("not_ready" in result) return Response.json({ error: "Activate the selected employee and complete its readiness checks before publishing Live Chat." }, { status: 409, headers });
  return Response.json({ config: result.config }, { headers });
}
