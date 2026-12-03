# AI Employee autonomy and action safety

AI Workforce supports two execution policies for enabled employee tools.

## Approval required

This is the default for every tool. The employee creates an approval request containing the normalized input and a hash. A workspace owner or admin reviews the request. Approval is tenant-bound, expires, and is consumed once before the database adapter runs.

## Automatic execution

Automatic execution is an explicit per-employee, per-tool choice made by a workspace owner or admin. It is not enabled by default.

The current automatic-execution allowlist is deliberately limited to:
- `crm.contact.update`
- `appointments.book`
- `tasks.create`
- `conversations.handoff`

The following action is never automatic in this release:
- `orders.create` — catalog-priced order creation always requires owner/admin approval.

The runtime also checks that the tool is enabled, validates and normalizes its arguments, and uses only server-registered adapters. Automatic actions run inside the inbound message database transaction, behind a transaction-scoped advisory lock and a savepoint. A duplicate inbound provider message is rejected by the existing external-message idempotency constraint before the employee runtime is invoked again. If an adapter fails, its savepoint is rolled back and the failure is returned to the model; it is not described as completed.

After an action, the model receives the actual adapter result and writes the customer-facing response. The runtime instructs the model not to describe pending or failed actions as completed. If final response generation fails, the action result is still persisted with the inbound transaction; the customer-facing fallback must not invent a success claim.

## Current limits

- Automatic appointment booking checks conflicts in the AI Workforce appointments table. It is not yet a synchronized external calendar availability check.
- Automatic CRM updates can change only fields accepted by the tool contract.
- Order creation remains approval-only.
- These actions are database operations; external provider delivery, payment capture, refunds, and other financial side effects are not part of this automatic-execution allowlist.
- The feature must pass CI and end-to-end tests before being considered production-ready. No production migration is required for the execution-mode setting because it is stored in the existing `agent_tools.config` JSONB column.
