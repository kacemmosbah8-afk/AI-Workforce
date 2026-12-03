# Provider usage and cost accounting

AI Workforce keeps plan entitlements, customer-facing usage, and provider cost accounting separate.

- `usage_records` remains the quota counter used to enforce plan allowances.
- `provider_usage_events` is an append-only tenant-scoped event ledger for provider consumption and later cost reconciliation.
- Each provider event is idempotent by workspace, provider, and event key.
- Model events capture the model and actual input/output/total tokens returned by the AI gateway where available.
- Provider cost is deliberately nullable. Do not invent costs from generic token counts or message counts: fill cost only from a provider-reported amount or a reviewed, versioned rate card.
- Meta message fees, email delivery, voice minutes, storage, and AI inference must be metered independently. Provider-specific pricing and country/category rules may change.
- Customer plan quotas and pass-through provider charges are different concepts. A quota breach must not silently become an unbounded platform expense.
- Never expose provider credentials, raw webhook payloads, or another tenant's usage events in customer-facing APIs.

## Current integration status

The AI runtime records actual token usage and model identity in the provider ledger. Retell call completion records billable minutes and the provider-reported call cost from `voice_calls.provider_cost_cents`; verify the cents and currency mapping against a real provider invoice before using it as financial reconciliation. WhatsApp/Instagram/email quota usage is recorded separately by channel and against one shared outbound-message allowance, so customers cannot bypass limits by switching channels. Their per-message provider fees still require category/country-aware Meta billing reconciliation. An event with unknown cost is not a cost estimate.
