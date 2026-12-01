import { tenant } from "@/lib/tenant";
import { getPaddleConfig, getPaddlePrice, getPaddlePriceId } from "@/lib/paddle";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "private, no-store" };

export async function GET() {
  const result = await tenant(async (client, workspaceId) => {
    const [plans, subscription, usage, workspace] = await Promise.all([
      client.query(
        "select id,plan_key,name,description,price_minor,currency,billing_interval,limits,features,is_active,sort_order from public.plans where is_active=true order by sort_order",
      ),
      client.query(
        `select s.id,s.status,s.provider,s.provider_subscription_id,s.provider_customer_id,
                s.provider_price_id,s.current_period_start,s.current_period_end,
                s.cancel_at_period_end,s.next_billed_at,s.last_payment_at,
                p.plan_key,p.name plan_name,p.limits,p.features
           from public.subscriptions s
           join public.plans p on p.id=s.plan_id
          where s.workspace_id=$1 limit 1`,
        [workspaceId],
      ),
      client.query(
        `select metric_key,coalesce(sum(quantity),0)::bigint as used
           from public.usage_records
          where workspace_id=$1
            and period_start=date_trunc('month',now())
            and period_end=date_trunc('month',now())+interval '1 month'
          group by metric_key`,
        [workspaceId],
      ),
      client.query(
        "select w.plan_key,p.name plan_name,p.limits,p.features from public.workspaces w left join public.plans p on p.plan_key=w.plan_key where w.id=$1",
        [workspaceId],
      ),
    ]);
    return {
      plans: plans.rows,
      subscription: subscription.rows[0] || null,
      usage: Object.fromEntries(usage.rows.map((row: any) => [row.metric_key, Number(row.used)])),
      current_plan: workspace.rows[0] || null,
    };
  });

  if (result === null) return Response.json({ error: "Unauthorized" }, { status: 401, headers });

  const config = getPaddleConfig();
  const providerReady = Boolean(config.apiKey && config.clientToken && config.webhookSecret);
  const plans = await Promise.all(result.plans.map(async (plan: any) => {
    if (plan.plan_key === "free") return { ...plan, checkout_ready: false, price: null };
    const priceId = getPaddlePriceId(plan.plan_key);
    let price = null;
    if (priceId && config.apiKey) {
      try { price = await getPaddlePrice(priceId); } catch { price = null; }
    }
    return {
      ...plan,
      checkout_ready: providerReady && Boolean(priceId),
      price_id_configured: Boolean(priceId),
      price,
    };
  }));

  return Response.json({
    plans,
    subscription: result.subscription,
    current_plan: result.current_plan,
    usage: result.usage,
    payment_provider: "paddle",
    payment_environment: config.environment,
    payment_provider_ready: providerReady,
    paddle_client_token: providerReady ? config.clientToken : null,
  }, { headers });
}
