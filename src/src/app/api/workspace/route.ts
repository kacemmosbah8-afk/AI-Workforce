import { tenant } from "@/lib/tenant";

export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "private, no-store" };

function sameOrigin(request: Request) {
  const origin = request.headers.get("origin");
  if (origin) {
    try { return new URL(origin).origin === new URL(request.url).origin; }
    catch { return false; }
  }
  return request.headers.get("sec-fetch-site") !== "cross-site";
}

export async function GET() {
  const result = await tenant(async (client, workspaceId) => {
    const row = await client.query(
      `select
         w.id,w.name,w.slug,w.plan_key,w.timezone,w.settings,w.created_at,
         m.role,
         p.full_name,p.email,p.avatar_url
       from public.workspaces w
       join public.workspace_members m
         on m.workspace_id=w.id
        and m.user_id::text=current_setting('app.user_id',true)
        and m.status='active'
       left join public.profiles p on p.id=m.user_id
       where w.id=$1 and w.deleted_at is null
       limit 1`,
      [workspaceId],
    );
    return row.rows[0] || null;
  });

  if (result === null) return Response.json({ error: "Unauthorized" }, { status: 401, headers });
  if (!result) return Response.json({ error: "Workspace not found" }, { status: 404, headers });
  return Response.json({ workspace: result }, { headers });
}

export async function PATCH(request: Request) {
  if (!sameOrigin(request)) return Response.json({ error: "Cross-origin requests are not allowed." }, { status: 403, headers });
  if (request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json") {
    return Response.json({ error: "Content-Type must be application/json." }, { status: 415, headers });
  }
  let body: any;
  try {
    const raw = await request.text();
    if (new TextEncoder().encode(raw).byteLength > 4000) return Response.json({ error: "Request is too large." }, { status: 413, headers });
    body = JSON.parse(raw);
  } catch {
    return Response.json({ error: "Invalid JSON body." }, { status: 400, headers });
  }
  if (!body || typeof body !== "object" || Array.isArray(body) ||
      Object.keys(body).some((key) => !["name", "timezone"].includes(key))) {
    return Response.json({ error: "Only workspace name and timezone may be updated." }, { status: 400, headers });
  }
  const name = typeof body.name === "string" ? body.name.trim() : "";
  const timezone = typeof body.timezone === "string" ? body.timezone.trim() : "";
  if (!name || name.length > 100) return Response.json({ error: "Workspace name must be between 1 and 100 characters." }, { status: 400, headers });
  try { new Intl.DateTimeFormat("en-US", { timeZone: timezone }).format(new Date()); }
  catch { return Response.json({ error: "Choose a valid IANA timezone." }, { status: 400, headers }); }

  const result = await tenant(async (client, workspaceId) => {
    const member = await client.query(
      `select role from public.workspace_members
        where workspace_id=$1 and user_id::text=current_setting('app.user_id',true) and status='active'
        limit 1`,
      [workspaceId],
    );
    if (!["owner", "admin"].includes(member.rows[0]?.role)) return { forbidden: true as const };
    const updated = await client.query(
      "update public.workspaces set name=$1,timezone=$2,updated_at=now() where id=$3 and deleted_at is null returning id,name,slug,plan_key,timezone,settings,updated_at",
      [name, timezone, workspaceId],
    );
    return updated.rows[0] ? { workspace: updated.rows[0] } : { missing: true as const };
  });

  if (result === null) return Response.json({ error: "Unauthorized" }, { status: 401, headers });
  if ("forbidden" in result) return Response.json({ error: "Only workspace owners and admins can change workspace settings." }, { status: 403, headers });
  if ("missing" in result) return Response.json({ error: "Workspace not found." }, { status: 404, headers });
  return Response.json({ workspace: result.workspace }, { headers });
}
