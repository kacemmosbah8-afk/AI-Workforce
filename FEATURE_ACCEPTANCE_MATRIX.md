# AI Workforce — Feature Acceptance Matrix

> Statuses are deliberately conservative. Existing tables or screens do not prove a complete working feature. Update evidence and tests as implementation progresses.

| Domain | Required capability | Existing evidence / known baseline | Initial status | Acceptance evidence required |
|---|---|---|---|---|
| AI Employees | Employee CRUD, role templates, custom roles | CRUD APIs, settings page, tenant-scoped version history/restore, 10 curated templates, launch-readiness API/UI, server-side activation gate including an explicit block until live channel health is verified, seven conversation scenarios with English and Arabic customer prompts, live inference and AI evaluation, including tenant-scoped company-knowledge retrieval and source disclosure; live provider execution not yet verified | PARTIAL | DB-backed E2E, tenant-isolation tests, live provider test with funded credits, tool sandbox execution, scheduled regression, release approval, and publish/rollback verification |
| AI Employees | Employee runtime, tool execution, evaluations | Live test runner checks the enabled Neon AI Gateway model catalog, generates a real reply, performs a separate AI evaluation, retrieves ready company-knowledge chunks within the employee workspace, and records latency/token metrics. QA runs/results are persisted with employee-version linkage; custom cases and suites, history/evidence APIs, version comparison, regression alerts, and an activation quality gate are implemented. Safe Tool Sandbox validates five tool contracts and deterministic outcomes with zero side effects. The model runtime exposes only enabled function schemas and queues validated proposals from WhatsApp context with message-level idempotency. Owner/admin approval is required; the action payload is immutable and hash-bound, and the approved action plus one-time approval consumption execute in the same tenant DB transaction. Five tenant-scoped DB adapters cover CRM updates, catalog-priced orders, serialized/conflict-checked appointments, workspace tasks with member validation, and human handoff with conversation locking. Owner-managed tool configuration, approval request/review APIs and the review panel are implemented. Approval schema/RLS/least-privilege grants and one-time consume/replay behavior are verified on both dedicated non-production Neon branches. External provider actions are not covered by these local adapters; authenticated WhatsApp-to-approval-to-action E2E has not yet been verified. | PARTIAL | Authenticated staging E2E across WhatsApp, approval UI and each adapter; DB-backed tenant-isolation/idempotency and rollback tests; external provider adapters/sandbox tests; distributed traces, evaluator calibration and failure handling |
| Channels | Unified inbox, normalized messages, assignment | conversations, messages, agent_channels, handoffs exist | PARTIAL | End-to-end inbox flows, filters, assignment, notes, human takeover |
| WhatsApp | Embedded signup and real message send/receive | Webhook foundation exists; required Meta app/WABA credentials and approvals absent | BLOCKED | Embedded signup, verified webhook, sandbox send/receive, token refresh and reconnect |
| Voice | Inbound/outbound calls and events | Retell route/storage foundation exists; provider key/number absent | BLOCKED | Provider sandbox call, signed webhook, call state machine, transcript and error tests |
| Live chat | Website widget and operator handoff | No confirmed end-to-end implementation evidence | NOT VERIFIED | Installable widget, identity/session, realtime messages, human takeover |
| Email | Inbound/outbound email channel | No confirmed provider integration evidence | NOT STARTED | OAuth/SMTP provider, inbound parsing, threading, delivery/bounce handling |
| CRM | Contacts, leads, pipeline, timeline, tasks | contacts, activity_events, business_tasks and related schema exist | PARTIAL | Full lead lifecycle, pipeline UI, search, ownership, timeline, conversion tests |
| Orchestration | Multi-agent delegation and supervisor | Workflows exist; no complete orchestration engine verified | NOT STARTED | Policy-driven delegation, shared context, loop limits, traces, failure recovery |
| Automation | Visual workflow builder | workflows/workflow_runs exist; execution currently limited | PARTIAL | Drag/drop builder, triggers, branches, delays, actions, versioning, retries |
| Automation | Event trigger engine | No complete event-driven runtime verified | NOT STARTED | Durable event dispatch, idempotency, retries, dead-letter and replay |
| Knowledge | PDF upload, parsing, chunking, retrieval | Private storage and chunking foundation exists; E2E not verified | PARTIAL | Authenticated upload, indexing, retrieval quality, source trace, delete/reindex |
| Knowledge | Website import, FAQ/catalog management | Not verified | NOT STARTED | Crawl/import pipeline, review/edit UI, refresh and source provenance |
| Operations | Appointments | appointments API and overlap prevention exist; Calendar sync incomplete | PARTIAL | Full UI, timezone rules, lifecycle, Google Calendar OAuth/sync tests |
| Operations | Orders and products | orders, order_items, products tables exist | PARTIAL | CRUD, status lifecycle, inventory/pricing rules, employee actions and audit |
| Operations | Approvals and teams | handoffs and workspace_members exist; approval workflow incomplete | NOT STARTED | Configurable approval gates, queues, role permissions and audit |
| Analytics | Reports and dashboards | report_runs and report_schedules; schedule runner exists; delivery channels absent | PARTIAL | Verified metric definitions, filters, charts, exports, scheduled email delivery |
| SaaS Admin | Workspaces and membership | workspaces, workspace_members, invitations; RLS enabled | PARTIAL | Signup-to-workspace E2E, RBAC matrix, tenant-isolation tests |
| SaaS Admin | Plans, subscriptions, usage | plans, subscriptions, usage_records exist; UI/API read-only and no billing provider | PARTIAL | Seeded plans, metering, quotas, checkout/webhooks, invoices and cancellation |
| SaaS Admin | Platform owner console | Not verified | NOT STARTED | Secure owner-only console, support audit, tenant lifecycle and controls |
| Integrations | Google Calendar | Appointment foundation only | BLOCKED | OAuth, scopes, token refresh, bidirectional sync and conflict handling |
| Integrations | Public API and outbound webhooks | Not verified | NOT STARTED | Scoped API keys, signing, delivery retries, logs, revocation and docs |
| Experience | Professional responsive design | Existing UI has been rejected by product owner | NEEDS REDESIGN | Approved design system, responsive screens, accessibility and usability review |
| Quality | CI/build and runtime verification | GitHub Actions clean install and Next.js production build passed on the latest fully verified code snapshot (run 46603726497); QA migration passed on a clean Neon clone branch; development branch has RLS, composite employee-level foreign keys and least-privilege grants verified, including negative RLS checks with missing/unrelated context. No Vercel preview runtime, provider sandbox, DB-backed application E2E or authenticated cross-tenant positive/negative matrix yet | PARTIAL | Route smoke tests, staging E2E, provider sandbox tests and security regression suite |
| Security | Tenant isolation and authorization | RLS enabled on public tables; app-role behavior needs systematic validation | NEEDS AUDIT | Cross-tenant negative tests, API auth matrix, secret and webhook review |

## Execution tracking

Use this table as the single source of truth. For each row, record:
- implementation PR/commit;
- environment tested (local/staging/provider sandbox);
- automated test names and results;
- known limitations;
- reviewer and date.

Never promote PARTIAL/BLOCKED/NOT STARTED to DONE based only on schema presence, mocked responses, or successful page rendering.
