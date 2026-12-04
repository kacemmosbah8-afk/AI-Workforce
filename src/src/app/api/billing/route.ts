import { tenant } from "@/lib/tenant";
import { getPaddleConfig, getPaddlePrice, getPaddlePriceId, isCardRequiredFreeTrialPrice, type PaddleBillingInterval } from "@/lib/paddle";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "private, no-store" };

export async function GET() {
  const result = await tenant(async (client, workspaceId) => {
    const [plans, subscription, usage, workspace, resources, transactions, notifications, adjustments] = await Promise.all([
      client.query(
        "select id,plan_key,name,description,price_minor,currency,billing_interval,limits,features,is_active,sort_order from public.plans where is_active=true order by sort_order",
      ),
      client.query(
        `select s.id,s.status,s.provider,s.provider_subscription_id,s.provider_customer_id,
                s.provider_price_id,s.current_period_start,s.current_period_end,
                s.cancel_at_period_end,s.next_billed_at,s.last_payment_at,s.billing_interval,s.trial_ends_at,
                p.plan_key,case when p.plan_key='pro' then 'Growth' else p.name end as plan_name,p.limits,p.features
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
        "select w.plan_key,case when p.plan_key='pro' then 'Growth' else p.name end as plan_name,p.limits,p.features from public.workspaces w left join public.plans p on p.plan_key=w.plan_key where w.id=$1",
        [workspaceId],
      ),
      client.query(
        `select
          (select count(*)::bigint from public.agents where workspace_id=$1 and deleted_at is null) as active_agents,
          (select count(*)::bigint from public.workflows where workspace_id=$1) as workflows,
          (select count(*)::bigint from public.workspace_members where workspace_id=$1 and status='active') as team_members,
          (select count(*)::bigint from public.agent_channels where workspace_id=$1 and is_enabled=true) as channels,
          (select coalesce(sum(case
             when metadata->>'size_bytes' ~ '^[0-9]+$' then (metadata->>'size_bytes')::bigint
             else 0 end),0)::bigint
             from public.agent_knowledge where workspace_id=$1) as knowledge_storage_bytes`,
        [workspaceId],
      ),
      client.query(
        `select provider_transaction_id,status,currency_code,subtotal_amount,tax_amount,total_amount,
                invoice_number,invoice_url,receipt_url,billed_at,completed_at,created_at
           from public.billing_transactions
          where workspace_id=$1
          order by created_at desc
          limit 30`,
        [workspaceId],
      ),
      client.query(
        `select id,notice_type,title,body,scheduled_for,created_at
           from public.billing_notifications
          where workspace_id=$1
          order by created_at desc
          limit 10`,
        [workspaceId],
      ),
      client.query(
        `select provider_adjustment_id,provider_transaction_id,action,status,reason,
                currency_code,total_amount,created_at,updated_at
           from public.billing_adjustments
          where workspace_id=$1
          order by created_at desc
          limit 30`,
        [workspaceId],
      ),
    ]);

    return {
      plans: plans.rows,
      transactions: transactions.rows,
      notifications: notifications.rows,
      adjustments: adjustments.rows,
      subscription: subscription.rows[0] || null,
      usage: {
        ...Object.fromEntries(usage.rows.map((row: any) => [row.metric_key, Number(row.used)])),
        ...Object.fromEntries(Object.entries(resources.rows[0] || {}).map(([key, value]) => [key, Number(value)])),
      },
      current_plan: workspace.rows[0] || null,
    };
  });

  if (result === null) return Response.json({ error: "Unauthorized" }, { status: 401, headers });

  const config = getPaddleConfig();
  const providerReady = Boolean(config.apiKey && config.clientToken && config.webhookSecret);
  const intervals: PaddleBillingInterval[] = ["month", "year"];
  const plans = await Promise.all(result.plans.map(async (plan: any) => {
    if (plan.plan_key === "free") {
      return { ...plan, prices: { month: null, year: null }, checkout_ready: false };
    }
    const prices = await Promise.all(intervals.map(async (interval) => {
      const priceId = getPaddlePriceId(plan.plan_key, interval);
      if (!priceId || !config.apiKey) return [interval, null] as const;
      try {
        const price = await getPaddlePrice(priceId);
        const trialReady = isCardRequiredFreeTrialPrice(price, interval);
        return [interval, {
          ...price,
          checkout_ready: providerReady && trialReady,
          trial_ready: trialReady,
        }] as const;
      } catch {
        return [interval, null] as const;
      }
    }));
    const priceMap = Object.fromEntries(prices);
    return {
      ...plan,
      name: plan.plan_key === "pro" ? "Growth" : plan.name,
      prices: priceMap,
      checkout_ready: intervals.some((interval) => Boolean(priceMap[interval]?.checkout_ready)),
    };
  }));

  return Response.json({
    plans,
    transactions: result.transactions,
    notifications: result.notifications,
    adjustments: result.adjustments,
    subscription: result.subscription,
    current_plan: result.current_plan,
    usage: result.usage,
    payment_provider: "paddle",
    payment_environment: config.environment,
    payment_provider_ready: providerReady,
    paddle_client_token: providerReady ? config.clientToken : null,
  }, { headers });
}
