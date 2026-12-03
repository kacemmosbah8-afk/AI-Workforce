export type ProviderUsageInput = {
  provider: string;
  service: string;
  metricKey: string;
  quantity: number;
  unit: string;
  idempotencyKey: string;
  agentId?: string | null;
  model?: string | null;
  inputTokens?: number | null;
  outputTokens?: number | null;
  providerCostAmount?: number | null;
  currencyCode?: string | null;
  costSource?: "unknown" | "provider_reported" | "estimated" | "manual_import";
  metadata?: Record<string, unknown>;
  occurredAt?: Date | string;
};

/**
 * Append a provider usage event without mixing provider COGS with plan quotas.
 * Cost stays explicitly unknown until it is supplied by a provider or reconciled
 * from a verified rate card. Duplicate event keys are harmless.
 */
export async function recordProviderUsage(
  client: any,
  workspaceId: string,
  input: ProviderUsageInput,
): Promise<boolean> {
  const identifier = /^[a-z][a-z0-9_]{1,63}$/;
  if (!identifier.test(input.provider) || !identifier.test(input.service) ||
      !/^[a-z][a-z0-9_]{1,95}$/.test(input.metricKey)) {
    throw new Error("Invalid provider usage identity.");
  }
  if (!Number.isFinite(input.quantity) || input.quantity < 0 ||
      !Number.isSafeInteger(input.inputTokens ?? 0) || (input.inputTokens ?? 0) < 0 ||
      !Number.isSafeInteger(input.outputTokens ?? 0) || (input.outputTokens ?? 0) < 0) {
    throw new Error("Invalid provider usage quantity.");
  }
  if (!input.idempotencyKey || input.idempotencyKey.length > 200 ||
      !input.unit || input.unit.length > 32) {
    throw new Error("Invalid provider usage event key or unit.");
  }
  const metadata = input.metadata ?? {};
  if (!metadata || typeof metadata !== "object" || Array.isArray(metadata) ||
      Buffer.byteLength(JSON.stringify(metadata), "utf8") > 8192) {
    throw new Error("Invalid provider usage metadata.");
  }

  const hasCost = input.providerCostAmount !== undefined && input.providerCostAmount !== null;
  const cost = hasCost ? input.providerCostAmount! : null;
  const currency = hasCost ? (input.currencyCode || "USD").toUpperCase() : null;
  const costSource = hasCost ? (input.costSource || "provider_reported") : "unknown";
  const allowedCostSources = new Set(["provider_reported", "estimated", "manual_import"]);
  if (hasCost && (cost === null || cost === undefined || !Number.isFinite(cost) || cost < 0 || !/^[A-Z]{3}$/.test(currency || "") ||
      !allowedCostSources.has(costSource))) {
    throw new Error("Provider cost requires a valid amount, currency, and source.");
  }
  if (!hasCost && input.costSource && input.costSource !== "unknown") {
    throw new Error("A cost source cannot be set without a cost amount.");
  }

  const occurredAt = input.occurredAt ? new Date(input.occurredAt) : new Date();
  if (!Number.isFinite(occurredAt.getTime())) throw new Error("Invalid provider usage timestamp.");

  const result = await client.query(
    `insert into public.provider_usage_events
      (workspace_id,agent_id,provider,service,metric_key,quantity,unit,model,
       input_tokens,output_tokens,provider_cost_amount,currency_code,cost_source,
       idempotency_key,metadata,occurred_at,period_start,period_end)
     values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15::jsonb,$16,
       date_trunc('month',$16::timestamptz)::date,
       (date_trunc('month',$16::timestamptz)+interval '1 month')::date)
     on conflict(workspace_id,provider,idempotency_key) do nothing
     returning id`,
    [
      workspaceId, input.agentId || null, input.provider, input.service, input.metricKey,
      input.quantity, input.unit, input.model || null, input.inputTokens ?? null,
      input.outputTokens ?? null, cost, currency, costSource, input.idempotencyKey,
      JSON.stringify(metadata), occurredAt.toISOString(),
    ],
  );
  return Boolean(result.rows[0]);
}
