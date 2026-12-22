async function lockQuota(client: any, workspaceId: string, quotaKey: string) {
  // All quota checks and the corresponding write must share the tenant transaction.
  // The transaction-scoped lock serializes competing requests for the same quota
  // without blocking unrelated workspaces or quota dimensions.
  await client.query(
    "select pg_advisory_xact_lock(hashtextextended($1, 0))",
    [workspaceId + ":quota:" + quotaKey],
  );
}


export class PlanLimitError extends Error {
  readonly code: string = "PLAN_LIMIT_REACHED";
  readonly limitKey: string;
  readonly limit: number;
  readonly used: number;

  constructor(limitKey: string, limit: number, used: number) {
    super("This workspace has reached its plan limit for " + limitKey + ".");
    this.name = "PlanLimitError";
    this.limitKey = limitKey;
    this.limit = limit;
    this.used = used;
  }
}

export class WorkspaceSubscriptionPausedError extends PlanLimitError {
  override readonly code = "WORKSPACE_SUBSCRIPTION_PAUSED";
  constructor() {
    super("subscription_paused", 0, 0);
    this.name = "WorkspaceSubscriptionPausedError";
    this.message = "This workspace subscription is paused. Resume billing to continue making changes.";
  }
}

async function assertWorkspaceNotPaused(client: any, workspaceId: string) {
  const result = await client.query(
    "select status from public.subscriptions where workspace_id=$1 limit 1",
    [workspaceId],
  );
  if (result.rows[0]?.status === "paused") throw new WorkspaceSubscriptionPausedError();
}

export async function assertPlanLimit(
  client: any,
  workspaceId: string,
  limitKey: string,
  metricKey: string,
  increment = 1,
) {
  await assertWorkspaceNotPaused(client, workspaceId);
  if (!Number.isFinite(increment) || increment < 0) throw new Error("Invalid usage reservation.");
  await lockQuota(client, workspaceId, metricKey);
  const plan = await client.query(
    `select p.limits
       from public.workspaces w
       join public.plans p on p.plan_key=w.plan_key and p.is_active=true
      where w.id=$1 and w.deleted_at is null
      limit 1`,
    [workspaceId],
  );
  const limits = plan.rows[0]?.limits;
  if (!limits || typeof limits !== "object" || !Object.prototype.hasOwnProperty.call(limits, limitKey)) {
    throw new Error("Workspace plan limits are not configured.");
  }
  const limit = Number(limits[limitKey]);
  if (!Number.isFinite(limit) || limit < 0) throw new Error("Workspace plan limit is invalid.");

  const usage = await client.query(
    `select coalesce(sum(quantity),0)::bigint as used
       from public.usage_records
      where workspace_id=$1 and metric_key=$2
        and period_start=date_trunc('month',now())
        and period_end=date_trunc('month',now())+interval '1 month'`,
    [workspaceId, metricKey],
  );
  const used = Number(usage.rows[0]?.used || 0);
  if (used + increment > limit) throw new PlanLimitError(limitKey, limit, used);
  return { limit, used, remaining: Math.max(0, limit - used) };
}

export async function assertActiveAgentLimit(client: any, workspaceId: string) {
  await assertWorkspaceNotPaused(client, workspaceId);
  await lockQuota(client, workspaceId, "active_agents");
  const plan = await client.query(
    `select p.limits->>'active_agents' as limit_value
       from public.workspaces w
       join public.plans p on p.plan_key=w.plan_key and p.is_active=true
      where w.id=$1 and w.deleted_at is null
      limit 1`,
    [workspaceId],
  );
  const limit = Number(plan.rows[0]?.limit_value);
  if (!Number.isFinite(limit) || limit < 0) throw new Error("Workspace agent limit is not configured.");
  const count = await client.query(
    "select count(*)::int as used from public.agents where workspace_id=$1 and deleted_at is null",
    [workspaceId],
  );
  const used = Number(count.rows[0]?.used || 0);
  if (used + 1 > limit) throw new PlanLimitError("active_agents", limit, used);
  return { limit, used, remaining: Math.max(0, limit - used) };
}

export async function assertPlanFeature(client: any, workspaceId: string, featureKey: string) {
  await assertWorkspaceNotPaused(client, workspaceId);
  const result = await client.query(
    `select coalesce((p.features->>$2)::boolean,false) as enabled
       from public.workspaces w
       join public.plans p on p.plan_key=w.plan_key and p.is_active=true
      where w.id=$1 and w.deleted_at is null
      limit 1`,
    [workspaceId, featureKey],
  );
  if (result.rows[0]?.enabled !== true) {
    const error = new Error("This feature is not included in the current workspace plan.");
    Object.assign(error, { code: "PLAN_FEATURE_REQUIRED", feature: featureKey });
    throw error;
  }
}

export async function recordUsage(
  client: any,
  workspaceId: string,
  agentId: string | null,
  metricKey: string,
  quantity: number,
  unit: string,
) {
  if (!Number.isFinite(quantity) || quantity < 0) throw new Error("Invalid usage quantity.");
  await client.query(
    `insert into public.usage_records
      (workspace_id,agent_id,metric_key,quantity,unit,period_start,period_end)
     values ($1,$2,$3,$4,$5,date_trunc('month',now()),date_trunc('month',now())+interval '1 month')`,
    [workspaceId, agentId, metricKey, quantity, unit],
  );
}

export async function assertWorkflowCountLimit(client: any, workspaceId: string) {
  await assertWorkspaceNotPaused(client, workspaceId);
  await lockQuota(client, workspaceId, "max_workflows");
  const plan = await client.query(
    `select p.limits->>'max_workflows' as limit_value
       from public.workspaces w
       join public.plans p on p.plan_key=w.plan_key and p.is_active=true
      where w.id=$1 and w.deleted_at is null
      limit 1`,
    [workspaceId],
  );
  const limit = Number(plan.rows[0]?.limit_value);
  if (!Number.isFinite(limit) || limit < 0) throw new Error("Workspace workflow limit is not configured.");
  const count = await client.query(
    "select count(*)::int as used from public.workflows where workspace_id=$1",
    [workspaceId],
  );
  const used = Number(count.rows[0]?.used || 0);
  if (used + 1 > limit) throw new PlanLimitError("max_workflows", limit, used);
  return { limit, used, remaining: Math.max(0, limit - used) };
}

export async function assertKnowledgeStorageLimit(client: any, workspaceId: string, incomingBytes: number) {
  await assertWorkspaceNotPaused(client, workspaceId);
  if (!Number.isSafeInteger(incomingBytes) || incomingBytes < 0) throw new Error("Invalid knowledge file size.");
  await lockQuota(client, workspaceId, "knowledge_storage_bytes");
  const plan = await client.query(
    `select p.limits->>'knowledge_storage_bytes' as limit_value
       from public.workspaces w
       join public.plans p on p.plan_key=w.plan_key and p.is_active=true
      where w.id=$1 and w.deleted_at is null
      limit 1`,
    [workspaceId],
  );
  const limit = Number(plan.rows[0]?.limit_value);
  if (!Number.isFinite(limit) || limit < 0) throw new Error("Workspace knowledge storage limit is not configured.");
  const usage = await client.query(
    `select coalesce(sum(case
      when metadata->>'size_bytes' ~ '^[0-9]+$' then (metadata->>'size_bytes')::bigint
      else 0 end),0)::bigint as used
     from public.agent_knowledge where workspace_id=$1`,
    [workspaceId],
  );
  const used = Number(usage.rows[0]?.used || 0);
  if (used + incomingBytes > limit) throw new PlanLimitError("knowledge_storage_bytes", limit, used);
  return { limit, used, remaining: Math.max(0, limit - used) };
}

export async function assertChannelLimit(
  client: any,
  workspaceId: string,
  channel: string,
  externalAccountId: string,
) {
  await assertWorkspaceNotPaused(client, workspaceId);
  await lockQuota(client, workspaceId, "channels");
  const plan = await client.query(
    `select p.limits->>'channels' as limit_value
       from public.workspaces w
       join public.plans p on p.plan_key=w.plan_key and p.is_active=true
      where w.id=$1 and w.deleted_at is null
      limit 1`,
    [workspaceId],
  );
  const limit = Number(plan.rows[0]?.limit_value);
  if (!Number.isFinite(limit) || limit < 0) throw new Error("Workspace channel limit is not configured.");
  const existing = await client.query(
    "select id from public.channel_accounts where workspace_id=$1 and channel=$2 and external_account_id=$3",
    [workspaceId, channel, externalAccountId],
  );
  if (existing.rows[0]) return { limit, used: 0, remaining: limit };
  const count = await client.query(
    "select count(*)::int as used from public.channel_accounts where workspace_id=$1 and status='connected'",
    [workspaceId],
  );
  const used = Number(count.rows[0]?.used || 0);
  if (used + 1 > limit) throw new PlanLimitError("channels", limit, used);
  return { limit, used, remaining: Math.max(0, limit - used) };
}
