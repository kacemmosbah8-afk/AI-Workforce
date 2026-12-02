import { tenant } from "@/lib/tenant";
import { getPaddleConfig, paddleRequest } from "@/lib/paddle";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "private, no-store" };

export async function POST() {
  const config = getPaddleConfig();
  if (!config.apiKey) return Response.json({ error: "Billing portal is not configured." }, { status: 503, headers });

  const result = await tenant(async (client, workspaceId) => {
    const member = await client.query(
      `select role from public.workspace_members
        where workspace_id=$1 and user_id::text=current_setting('app.user_id',true) and status='active'
        limit 1`,
      [workspaceId],
    );
    if (!["owner", "admin"].includes(member.rows[0]?.role)) return { forbidden: true as const };
    const subscription = await client.query(
      "select provider,provider_customer_id,provider_subscription_id from public.subscriptions where workspace_id=$1 limit 1",
      [workspaceId],
    );
    if (!subscription.rows[0] || subscription.rows[0].provider !== "paddle" ||
        !subscription.rows[0].provider_customer_id || !subscription.rows[0].provider_subscription_id) {
      return { missing: true as const };
    }
    return {
      customerId: subscription.rows[0].provider_customer_id,
      subscriptionId: subscription.rows[0].provider_subscription_id,
    };
  });

  if (result === null) return Response.json({ error: "Unauthorized" }, { status: 401, headers });
  if ("forbidden" in result) return Response.json({ error: "Only workspace owners and admins can manage billing." }, { status: 403, headers });
  if ("missing" in result) return Response.json({ error: "No Paddle subscription is linked to this workspace." }, { status: 404, headers });

  try {
    const portal = await paddleRequest<{ data?: { urls?: { general?: { overview?: string }; subscriptions?: Array<{ view_subscription?: string }> } } }>(
      "/customers/" + encodeURIComponent(result.customerId) + "/portal-sessions",
      {
        method: "POST",
        body: JSON.stringify({ subscription_ids: [result.subscriptionId] }),
      },
    );
    const url = portal.data?.urls?.subscriptions?.[0]?.view_subscription ||
      portal.data?.urls?.general?.overview;
    if (!url || !/^https:\/\//i.test(url)) throw new Error("Paddle did not return a secure portal URL.");
    return Response.json({ url }, { headers });
  } catch {
    return Response.json({ error: "Could not create a secure billing portal session." }, { status: 502, headers });
  }
}
