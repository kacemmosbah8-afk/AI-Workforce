import { createHash, randomBytes } from "node:crypto";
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

async function readBody(request: Request) {
  if (request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json") {
    return { error: "Content-Type must be application/json." } as const;
  }
  try {
    const raw = await request.text();
    if (new TextEncoder().encode(raw).byteLength > 4000) return { error: "Request is too large." } as const;
    const body = JSON.parse(raw);
    if (!body || typeof body !== "object" || Array.isArray(body)) return { error: "Invalid JSON body." } as const;
    return { body } as const;
  } catch {
    return { error: "Invalid JSON body." } as const;
  }
}

export async function GET() {
  const result = await tenant(async (client, workspaceId) => {
    const access = await client.query(
      `select role from public.workspace_members
        where workspace_id=$1 and user_id::text=current_setting('app.user_id',true)
          and status='active' limit 1`, [workspaceId],
    );
    if (!["owner", "admin"].includes(access.rows[0]?.role)) return { forbidden: true as const };
    const invitations = await client.query(
      `select id,email,role,expires_at,created_at,
              case when expires_at <= now() then 'expired' else 'pending' end as status
         from public.workspace_invitations
        where workspace_id=$1 and accepted_at is null and revoked_at is null
        order by created_at desc limit 100`, [workspaceId],
    );
    return { invitations: invitations.rows };
  });
  if (result === null) return Response.json({ error: "Unauthorized" }, { status: 401, headers });
  if ("forbidden" in result) return Response.json({ error: "Only workspace owners and admins can manage invitations." }, { status: 403, headers });
  return Response.json(result, { headers });
}

export async function POST(request: Request) {
  if (!sameOrigin(request)) return Response.json({ error: "Cross-origin requests are not allowed." }, { status: 403, headers });
  const parsed = await readBody(request);
  if ("error" in parsed) return Response.json({ error: parsed.error }, { status: parsed.error === "Content-Type must be application/json." ? 415 : 400, headers });
  const email = typeof parsed.body.email === "string" ? parsed.body.email.trim().toLowerCase() : "";
  if (email.length > 320 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return Response.json({ error: "Enter a valid email address." }, { status: 400, headers });
  }
  // Invitations are deliberately limited to the member role. Privilege escalation
  // (admin/owner invitations) requires a separate owner-only approval flow.
  const token = randomBytes(32).toString("hex");
  const tokenHash = createHash("sha256").update(token).digest("hex");
  const result = await tenant(async (client, workspaceId) => {
    const access = await client.query(
      `select role from public.workspace_members
        where workspace_id=$1 and user_id::text=current_setting('app.user_id',true)
          and status='active' limit 1`, [workspaceId],
    );
    if (!["owner", "admin"].includes(access.rows[0]?.role)) return { forbidden: true as const };
    // Expired invitations are closed before inserting a replacement so the
    // workspace/email uniqueness guard remains effective without blocking resends.
    await client.query(
      `update public.workspace_invitations set revoked_at=now()
        where workspace_id=$1 and email=$2 and accepted_at is null
          and revoked_at is null and expires_at<=now()`,
      [workspaceId, email],
    );
    const existing = await client.query(
      `select 1 from public.workspace_members m join public.profiles p on p.id=m.user_id
        where m.workspace_id=$1 and lower(p.email)=lower($2) and m.status='active' limit 1`,
      [workspaceId, email],
    );
    if (existing.rowCount) return { conflict: "This person is already an active workspace member." } as const;
    const pending = await client.query(
      `select id from public.workspace_invitations
        where workspace_id=$1 and email=$2 and accepted_at is null and revoked_at is null and expires_at>now()
        limit 1`, [workspaceId, email],
    );
    if (pending.rowCount) return { conflict: "An active invitation already exists for this email." } as const;
    const inserted = await client.query(
      `insert into public.workspace_invitations(workspace_id,email,role,token_hash,invited_by,expires_at)
       values($1,$2,'member',$3,current_setting('app.user_id',true)::uuid,now()+interval '7 days')
       returning id,email,role,expires_at,created_at`,
      [workspaceId, email, tokenHash],
    );
    const workspace = await client.query("select name from public.workspaces where id=$1", [workspaceId]);
    return { invitation: inserted.rows[0], token, workspaceName: workspace.rows[0]?.name || "your workspace" };
  });
  if (result === null) return Response.json({ error: "Unauthorized" }, { status: 401, headers });
  if ("forbidden" in result) return Response.json({ error: "Only workspace owners and admins can invite members." }, { status: 403, headers });
  if ("conflict" in result) return Response.json({ error: result.conflict }, { status: 409, headers });

  const requestOrigin = new URL(request.url).origin;\n  const configuredBaseUrl = process.env.APP_BASE_URL?.trim();\n  const baseUrl = process.env.VERCEL_ENV === "production" && configuredBaseUrl ? configuredBaseUrl : requestOrigin;
  const invitationUrl = new URL("/invite/accept?token=" + encodeURIComponent(result.token), baseUrl).toString();
  let emailDelivery: "sent" | "manual_link_required" = "manual_link_required";
  const resendKey = process.env.RESEND_API_KEY?.trim();
  const fromEmail = process.env.RESEND_FROM_EMAIL?.trim();
  if (resendKey && fromEmail) {
    const htmlEntities: Record<string, string> = {
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
    };
    const escapeHtml = (value: string) => value.replace(/[&<>"']/g, (character) => htmlEntities[character] || character);
    try {
      const delivery = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: {
          Authorization: "Bearer " + resendKey,
          "Content-Type": "application/json",
          "Idempotency-Key": "workspace-invitation:" + result.invitation.id,
        },
        body: JSON.stringify({
          from: fromEmail,
          to: [email],
          subject: "You're invited to " + result.workspaceName + " on AI Workforce",
          text: "You've been invited to join " + result.workspaceName + " on AI Workforce. Accept your invitation: " + invitationUrl,
          html: "<p>You've been invited to join <strong>" + escapeHtml(result.workspaceName) + "</strong> on AI Workforce.</p><p><a href=\"" + escapeHtml(invitationUrl) + "\">Accept invitation</a></p><p>This link expires in seven days and can only be used by the invited email address.</p>",
        }),
        cache: "no-store",
        signal: AbortSignal.timeout(12000),
      });
      if (delivery.ok) emailDelivery = "sent";
    } catch {
      // Keep the invitation usable through the one-time link if email delivery is unavailable.
    }
  }
  return Response.json({
    invitation: result.invitation,
    invitation_url: invitationUrl,
    email_delivery: emailDelivery,
    // The raw token is returned once only; only its SHA-256 hash is persisted.
    token: result.token,
  }, { status: 201, headers });
}

export async function DELETE(request: Request) {
  if (!sameOrigin(request)) return Response.json({ error: "Cross-origin requests are not allowed." }, { status: 403, headers });
  const parsed = await readBody(request);
  if ("error" in parsed) return Response.json({ error: parsed.error }, { status: parsed.error === "Content-Type must be application/json." ? 415 : 400, headers });
  const id = typeof parsed.body.id === "string" ? parsed.body.id : "";
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id)) {
    return Response.json({ error: "A valid invitation ID is required." }, { status: 400, headers });
  }
  const result = await tenant(async (client, workspaceId) => {
    const access = await client.query(
      `select role from public.workspace_members
        where workspace_id=$1 and user_id::text=current_setting('app.user_id',true)
          and status='active' limit 1`, [workspaceId],
    );
    if (!["owner", "admin"].includes(access.rows[0]?.role)) return { forbidden: true as const };
    const revoked = await client.query(
      `update public.workspace_invitations set revoked_at=now()
        where workspace_id=$1 and id=$2 and accepted_at is null and revoked_at is null
        returning id`, [workspaceId, id],
    );
    return { revoked: Boolean(revoked.rowCount) };
  });
  if (result === null) return Response.json({ error: "Unauthorized" }, { status: 401, headers });
  if ("forbidden" in result) return Response.json({ error: "Only workspace owners and admins can revoke invitations." }, { status: 403, headers });
  if (!result.revoked) return Response.json({ error: "Invitation not found or already closed." }, { status: 404, headers });
  return Response.json({ revoked: true }, { headers });
}
