import { tenant } from "@/lib/tenant";
import { isJsonRequest, isSameOriginRequest, readJsonObject } from "@/lib/request-security";

export const runtime = "nodejs";
const headers = { "Cache-Control": "private, no-store" };
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export async function DELETE(request: Request) {
  if (!isSameOriginRequest(request)) return Response.json({ error: "Cross-origin requests are not allowed." }, { status: 403, headers });
  if (!isJsonRequest(request)) return Response.json({ error: "Content-Type must be application/json." }, { status: 415, headers });
  const body = await readJsonObject(request, 1_000);
  if (!body || Object.keys(body).some((key) => key !== "channel_account_id") ||
      typeof body.channel_account_id !== "string" || !uuid.test(body.channel_account_id)) {
    return Response.json({ error: "A valid channel account ID is required." }, { status: 400, headers });
  }

  const result = await tenant(async (client, workspaceId) => {
    const member = await client.query(
      "select role from public.workspace_members where workspace_id=$1 and user_id::text=current_setting('app.user_id',true) and status='active' limit 1",
      [workspaceId],
    );
    if (!["owner", "admin"].includes(member.rows[0]?.role)) return { forbidden: true as const };
    const account = await client.query(
      "select id,external_account_id from public.channel_accounts where workspace_id=$1 and id=$2 and provider='whatsapp'",
      [workspaceId, body.channel_account_id],
    );
    if (!account.rows[0]) return { missing: true as const };
    await client.query(
      "delete from public.channel_credentials where workspace_id=$1 and channel_account_id=$2",
      [workspaceId, body.channel_account_id],
    );
    await client.query(
      "update public.channel_accounts set status='disconnected',updated_at=now() where workspace_id=$1 and id=$2",
      [workspaceId, body.channel_account_id],
    );
    await client.query(
      "update public.integrations set status='disconnected',updated_at=now() where workspace_id=$1 and provider='whatsapp' and external_account_id=$2",
      [workspaceId, account.rows[0].external_account_id],
    );
    return { disconnected: true as const };
  });
  if (result === null) return Response.json({ error: "Unauthorized" }, { status: 401, headers });
  if ("forbidden" in result) return Response.json({ error: "Only workspace owners and admins can disconnect WhatsApp." }, { status: 403, headers });
  if ("missing" in result) return Response.json({ error: "WhatsApp account not found." }, { status: 404, headers });
  return Response.json(result, { headers });
}
