# AI Workforce — Product Blueprint

> Product contract and implementation north star. This document describes the intended complete product, not a claim that every capability is already implemented.

> Owner-only technical prerequisites and release gates: see [docs/LAUNCH_READINESS.md](docs/LAUNCH_READINESS.md). This separates platform engineering work from external accounts, approvals and credentials that the platform owner must supply.

## Launch decisions (owner-approved)

These are the approved commercial defaults for the first public launch:

- Target market: global from day one.
- Primary plan and billing currency: USD.
- Free trial: 7 days.
- Billing cadence: monthly and annual subscriptions.
- Launch product language: English.
- Localization architecture: locale-aware from the start; Arabic and French can be added later without restructuring product data or UI.
- Customer setup principle remains unchanged: customers sign up, choose a plan, and use the product; platform-owned provider credentials and infrastructure are configured by the platform owner.

Implementation notes:
- Keep prices and subscription amounts in integer minor units with an explicit ISO currency code; never assume every tenant uses the same currency for their own business records.
- Model trial start/end, conversion, cancellation, expiration, grace periods, and entitlement enforcement explicitly.
- Support UTC persistence and tenant-local display/timezone preferences for a global customer base.
- Global availability is not a promise that every payment provider, channel, or country is supported; verify merchant-country eligibility, payout, tax, and provider coverage before enabling checkout in a market.
- Trial requires a payment card at signup; clearly disclose the 7-day trial end date, first charge date, renewal amount, and cancellation path before confirmation.
- Billing must be provider-agnostic behind an internal payment adapter and normalized subscription/payment webhook model. Stripe or Paddle may be integrated later after merchant eligibility, payout, tax, and compliance checks; do not hard-code provider-specific assumptions into entitlements.
- Proposed launch pricing (commercial recommendation, not yet live checkout configuration): Starter $49/month or $490/year; Growth $149/month or $1,490/year; Business $399/month or $3,990/year; Enterprise custom quote. Annual pricing is equivalent to 10 months of monthly billing.
- Proposed plan packaging: Starter up to 3 seats and 2 AI employees; Growth up to 10 seats and 10 AI employees; Business up to 25 seats and 25 AI employees; Enterprise custom limits. These are initial packaging targets and must be calibrated against measured inference, voice, messaging, storage, and support costs before public launch.
- Keep external provider pass-through fees (for example, Meta messaging and telephony) transparent and separate from platform subscription entitlements, or deduct them from clearly disclosed prepaid usage balances. Never promise unlimited costly provider usage on a fixed subscription.
- Final checkout activation is blocked until a payment provider confirms merchant onboarding and card processing for the platform owner's legal entity and payout country.

## Product vision

AI Workforce is a multi-tenant SaaS platform that lets a company create, manage, supervise, and improve a coordinated team of AI employees. It is not a single chatbot. Each employee has a role, identity, instructions, knowledge, tools, channels, permissions, goals, and measurable outcomes.

## Product principles

1. Complete workflows, not decorative screens: every feature needs UI, API, persistence, authorization, validation, observability, and tests.
2. Tenant isolation by default: every business record is scoped to a workspace; authorization is enforced server-side and by database policies.
3. Human control: sensitive actions require configurable approval; handoff to a human is always available.
4. Honest integrations: show connected/healthy only after a real provider handshake and verified event flow.
5. Simple onboarding: role → channel → company knowledge → test → activate. Hide infrastructure complexity.
6. Resilient operations: idempotency, retries with limits, dead-letter/recovery paths, audit trail, and clear failure states.
7. Progressive capability: ship a reliable vertical slice before expanding breadth.

## Core product domains

### 1. AI Employees
Role templates and custom employees for sales, customer support, reception, appointment booking, voice calling, lead qualification, follow-up, operations, and marketing. Configure name, avatar, language, tone, system instructions, objectives, availability, tools, escalation rules, permissions, and KPIs. Support versioning, test playground, draft/published states, rollback, and per-employee knowledge/channel assignments.

### 2. Channels and unified inbox
WhatsApp Business, inbound/outbound voice, website live chat, email, and extensible channels. Normalize conversations, messages, attachments, delivery states, identities, and provider events. Provide assignment, filters, search, internal notes, human takeover, transfer between AI employees, and complete conversation history.

### 3. CRM
Contacts, companies, leads, custom fields, tags, source attribution, interaction timeline, tasks, reminders, ownership, and configurable sales pipelines with stages, values, and conversion tracking.

### 4. Workforce orchestration
Multi-agent routing, delegation, shared task context, role-based handoffs, supervisor policies, queues, concurrency limits, escalation, and traceable execution. A coordinator must select the next employee/tool based on explicit policy and context.

### 5. Workflow automation
Visual builder with triggers, conditions, branches, delays, schedules, actions, reusable subflows, test mode, versioning, execution history, retries, and failure recovery. Triggers include inbound message/call, lead created/updated, appointment, order, status change, and schedule.

### 6. Company knowledge
Upload and index PDF/documents, FAQs, products, services, prices, policies, and website content. Support chunking, retrieval, citations/source traceability, workspace-shared and employee-specific collections, re-indexing, deletion, access controls, and ingestion status.

### 7. Business operations
Products/catalog, orders, order items, appointments, tasks, approvals, teams, human handoff queues, and calendar synchronization. Configurable approval gates for refunds, cancellations, discounts, purchases, and other sensitive actions.

### 8. Analytics and reporting
Dashboards for employee and channel performance, conversation/call volumes, response times, leads, funnel conversion, bookings, sales, resolution, handoffs, usage, and cost. Date filters, export, scheduled reports, alerts, and explainable metric definitions.

### 9. SaaS administration
Signup, organization/workspace creation, invitations, roles and permissions, tenant isolation, plans, subscriptions, usage metering, quotas, billing portal, payment lifecycle, platform owner administration, support access with audit, and account lifecycle controls.

### 10. Integrations and ecosystem
Provider OAuth/embedded onboarding, credential vaulting, webhooks, public API keys, outbound webhooks, Google Calendar, WhatsApp Business, voice provider, email, external CRMs, and future marketplace for employee templates, workflows, and integrations.

## Cross-cutting requirements

- Authentication, session security, RBAC, workspace membership, and tenant-scoped data access.
- Input validation, rate limits, secret management, CSRF/origin protections where applicable.
- Idempotency for provider webhooks and side-effecting operations.
- Structured logs, audit events, tracing/correlation IDs, health checks, and actionable errors.
- Accessibility, responsive layouts, English-first launch with locale-ready architecture for Arabic and French, timezone/currency/locale handling.
- Automated unit, integration, authorization, tenant-isolation, and end-to-end tests.
- Feature flags for incomplete or provider-dependent capabilities.
- No production rollout until CI, migration review, staging runtime, and explicit release approval pass.

## Customer onboarding target

1. Create workspace and invite teammates.
2. Pick an AI employee role or create a custom one.
3. Connect a channel through provider-native OAuth/embedded signup where available.
4. Add company knowledge by upload, form, or website import.
5. Run a safe test conversation/call.
6. Review permissions and approval rules.
7. Activate and monitor from the unified inbox and analytics.

## Delivery order

- Phase 0 — Baseline: inventory, CI/build, security and tenant-isolation audit, design system, error/observability baseline.
- Phase 1 — Core workspace: auth, onboarding, employees, knowledge, channel abstraction, inbox, CRM foundations.
- Phase 2 — Reliable conversations: live channel integrations, human handoff, tool execution, employee runtime and evaluation.
- Phase 3 — Operations: appointments, orders, tasks, calendar sync, workflow engine.
- Phase 4 — Workforce intelligence: multi-agent orchestration, analytics, scheduled reporting, cost and quality measurement.
- Phase 5 — SaaS commercialization: plans, usage limits, billing, owner console, support tooling.
- Phase 6 — Ecosystem and scale: public APIs, webhooks, marketplace, advanced governance, performance and localization.

## Definition of done

A capability is DONE only when its user flow works end-to-end in a non-production environment; UI, API, database, authorization, tenant isolation, validation, loading/empty/error states, auditability, tests, and operational documentation are present; provider-dependent paths have passed a real sandbox handshake; and no critical build/runtime/security defects remain. Otherwise it must be labelled PARTIAL, BLOCKED, or NOT STARTED.
