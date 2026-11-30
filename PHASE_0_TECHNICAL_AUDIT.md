# AI Workforce — Phase 0 Technical Audit

Audit date: 2026-12-01  
Scope: repository source and read-only inspection of the existing Neon production branch. No production data or schema was modified.

## Repository and build

- Private repository: `kacemmosbah8-afk/AI-Workforce`, default branch `main`.
- Application source is under `src/`; Vercel project root is configured to `src`.
- Next.js 16 / React 19 / TypeScript 5.7 application.
- Source inventory recorded in README: 62 paths, 48 recovered directly and 14 reconstructed.
- GitHub Actions build verification workflow exists and runs `npm install` then `npm run build` with Node 24.
- Latest run observed during this audit: run #21, commit `1d950c52f49c263c04d539a2e5ea2a746a12808a`; it was still in progress at the time of inspection. Do not treat build as passing until the run concludes successfully.

## Database inventory

The production database currently exposes 33 application tables in `public`:

`activity_events`, `agent_channels`, `agent_knowledge`, `agent_knowledge_chunks`, `agent_tools`, `agent_versions`, `agents`, `appointments`, `audit_logs`, `business_tasks`, `channel_accounts`, `channel_credentials`, `contacts`, `conversations`, `handoffs`, `integrations`, `invitations`, `messages`, `order_items`, `orders`, `plans`, `products`, `profiles`, `report_runs`, `report_schedules`, `subscriptions`, `usage_records`, `voice_calls`, `webhook_events`, `workflow_runs`, `workflows`, `workspace_members`, `workspaces`.

All 33 public tables have row-level security enabled and one policy each. Most tenant-owned policies check both workspace context and active membership. A subset of policies named `tenant_isolation` checks the transaction-local `app.workspace_id` setting only; this needs targeted negative authorization tests and a consistent policy design review. RLS is enabled but `FORCE ROW LEVEL SECURITY` is false on these tables. The application role's ownership, grants, and bypass flags must remain part of the security test.

## Confirmed implementation gaps and risks

### P0 — Build and runtime baseline
- CI build result is not yet confirmed.
- No staging end-to-end smoke suite has been evidenced.
- No release approval or production deployment is authorized by this audit.

### P1 — Workflow execution correctness
- The previous workflow runner executed steps sequentially and caught failures inside the workspace transaction. A later failing step could therefore leave earlier business side effects committed.
- Patched the runner to create a savepoint after recording the run, roll back all action side effects on failure, and preserve a failed run record. This change is committed as `1d950c52f49c263c04d539a2e5ea2a746a12808a`.
- The runner still supports only `create_task` and `create_appointment`; no durable event trigger engine, branches, delays, retries, or multi-agent orchestration is verified.
- The appointment overlap check is application-level and can race under concurrent requests; enforce conflict safety at the database level before treating booking as production-safe.

### P1 — Tenant isolation
- `tenant()` obtains a Neon Auth session and calls `withWorkspace()`, which starts a transaction, invokes `bootstrap_workspace`, and sets transaction-local user/workspace context.
- All tenant access needs API-level authorization tests and cross-tenant negative tests, not only schema inspection.
- Review policies using workspace context without an explicit membership predicate, and verify database role ownership/privileges and all SECURITY DEFINER functions.

### P1 — User experience truthfulness
- Workforce dashboard currently contains hard-coded sample identity text (including “Acme workspace”) and a static “All systems” indicator. These are not live workspace/provider states and must be removed or backed by real data.
- Existing design has been rejected by the product owner. A full design-system and information-architecture redesign is required; cosmetic tweaks are not sufficient.

### P2 — Input validation
- Workflow endpoint now rejects malformed JSON and action failures are atomic.
- Tasks POST currently has minimal validation; validate JSON shape, title/description lengths, priority enum, and due-date format before database writes.
- Audit other write endpoints for consistent schema validation and safe error handling.

## Provider and service readiness (previously verified in project review)

- WhatsApp: webhook foundation exists, but Meta app credentials, WABA/phone identity, provider onboarding approvals, and a real send/receive test are absent.
- Voice: Retell route foundation exists, but API key/phone configuration and a real provider sandbox call are absent.
- AI inference: gateway configuration exists, but live inference is not verified and credits are not ready.
- Google Calendar: appointment storage exists; OAuth and reliable bidirectional synchronization are incomplete.
- Billing: plans/subscriptions/usage tables exist; checkout, provider webhooks, invoices, and customer billing lifecycle are incomplete.
- Knowledge: PDF storage/parsing/chunking foundation exists; authenticated end-to-end upload and retrieval are not yet proven.
- Reports: scheduled run foundation exists; delivery through email/WhatsApp is not implemented or verified.

## Next execution order

1. Get CI build green; fix TypeScript/build failures without touching production.
2. Add automated test harness and staging smoke tests.
3. Complete auth/session/RBAC and tenant-isolation negative tests; remediate policy gaps through reviewed migrations.
4. Remove fake dashboard identity/health claims and redesign the app shell and onboarding.
5. Complete AI employee lifecycle and safe runtime.
6. Complete channel adapter abstraction and real provider onboarding in sandbox.
7. Build unified inbox and human handoff.
8. Build CRM and event-driven workflow engine with durable execution.
9. Complete appointments/orders/knowledge integrations and approvals.
10. Complete analytics, billing, platform administration, APIs and marketplace.

## Change log

- 2026-12-01: Added product blueprint and feature acceptance matrix.
- 2026-12-01: Made workflow action side effects atomic using a transaction savepoint. Pending CI verification.
