# AI Workforce — Launch Readiness & Owner Setup

This document separates product engineering from external owner-operated prerequisites. A missing provider account or secret must never be presented as a customer setup task.

## 1. Product engineering: must be completed before public launch

These are platform responsibilities, not customer responsibilities.

- [ ] Build and validate the complete signup, workspace creation, onboarding and first-value journey.
- [ ] Verify tenant isolation and role permissions across every API, background worker, file operation and admin action.
- [ ] Complete the AI employee runtime: model routing, tool execution, bounded delegation, durable jobs, cancellation, retries, audit trail and human approval.
- [ ] Complete knowledge ingestion, extraction, indexing, retrieval, source citations, re-indexing and deletion.
- [ ] Complete all customer-facing channels: WhatsApp, Instagram, email, hosted live chat and voice; include connection state, health checks, inbound/outbound, delivery status and human handoff.
- [ ] Complete core operations: CRM, contacts, deals, orders, inventory, appointments, tasks, calendars and workflow automation.
- [ ] Complete usage enforcement before expensive work starts. Use atomic reservations for concurrent AI, message and voice requests, then reconcile against actual provider usage.
- [ ] Complete subscription lifecycle: trial reminders, customer payment-update flow, refund/reversal reconciliation, and automated lifecycle notifications. **Implemented foundation:** signed/idempotent Paddle events, stale-event ordering protection, minimized webhook audit payloads, monthly/annual seven-day card-required trial price validation, transaction ledger, last-payment tracking, and `past_due` recovery state that preserves the paid plan until Paddle confirms cancellation/expiry. Payment recovery (`past_due`) preserves access; paused subscriptions retain their plan identity for billing display but quota-backed writes, AI usage, channel additions, workflow creation and storage changes are blocked with a clear read-only error until Paddle reports resumed/active. Cancellation/expiry removes paid entitlement. Added durable tenant-scoped in-app notices for trial end in 3 days, trial end tomorrow, and payment past-due, materialized idempotently by the authenticated billing worker and shown in the billing page. Still required: verify Paddle sandbox event sequences, payment recovery and cancellation end-to-end; email reminders and payment notices now have a durable Resend delivery queue with owner-recipient routing, idempotency keys, bounded retries and stale-lease recovery; delivery remains skipped until the owner configures a verified `RESEND_FROM_EMAIL` and `RESEND_API_KEY`, then must pass a real inbox test; Paddle `adjustment.created` and `adjustment.updated` events now write tenant-scoped refund/credit/chargeback records to a separate adjustment ledger and display them in billing history; still required: verify sandbox approval/rejection/chargeback event sequences and define any refund-specific entitlement policy before applying automatic access changes.
- [ ] Complete owner operations: provider readiness, safe secret management, usage/cost reconciliation, queue health, failed-job recovery, tenant support and audit logs.
- [ ] Complete security, abuse prevention, rate limits, data retention/export/deletion, backups and restore drills.
- [ ] Complete accessibility, responsive design, empty/error/loading states, onboarding guidance and customer support surfaces.
- [ ] Run isolated Preview integration and end-to-end tests with synthetic data. Never use Production data to seed Preview.
- [ ] Verify scheduled workers run at the required cadence. A daily Hobby cron is not a substitute for near-real-time queue processing.

## 2. Owner prerequisites: external accounts and credentials

Only the platform owner supplies these. Customers should not be asked to create provider accounts or paste API keys.

| Capability | Owner needs to provide | External verification before launch |
|---|---|---|
| Authentication email | Neon Auth email/password sign-in with required email verification, OTP delivery, and a production sender domain | Sign-up, sign-in verification, resend, and verified-email invitation acceptance pass in staging and production |
| AI runtime | AI Gateway credentials and funded account (or selected model-provider credentials) | Successful staging inference, enabled models, spend caps and rate limits |
| Secret encryption | Strong application encryption key | Rotation/recovery procedure and encrypted-secret round-trip test |
| WhatsApp | Meta Business/app, app secret, verify token, Embedded Signup configuration | Business verification, app review, messaging permissions, approved test number, webhook verification |
| Instagram | Meta app and authorized professional Instagram account | Messaging permission approval, account authorization and inbound/outbound test |
| Email | Resend API key and webhook signing secret | Verified sending domain, inbound receiving domain, SPF/DKIM/DMARC, signed inbound webhook and delivery test |
| Voice | Retell API key and funded/approved account | Eligible phone number, inbound/outbound permissions, webhook signature test and real call test |


| Knowledge storage | Private S3-compatible bucket credentials, endpoint and region | Private access, encryption, lifecycle/retention, upload/download/delete test |
| Payments (initial) | Paddle API key, client token, webhook secret and six recurring monthly/annual price IDs | Merchant approval and payout eligibility, sandbox checkout, card-required 7-day trial, renewal, cancellation, failed payment and replay tests |
| Payments (future provider) | Stripe adapter is planned behind the same internal billing contract; no Stripe credentials or checkout are active yet | Add only after the owner's genuine legal entity and payout country are eligible, Stripe onboarding is approved, and sandbox/live webhook and lifecycle tests pass |
| Public application | Production domain and canonical app URL | HTTPS, DNS, callback URLs, email links and domain ownership |
| Background processing | CRON_SECRET and reliable scheduler/queue trigger | Authenticated worker invocation, retries, concurrency, alerting and recovery |
| Operations | Owner/admin identity and support contact | MFA, recovery route, incident contact and access review |

Outbound voice now reserves 15 plan minutes atomically before requesting a Retell call and releases that reservation after the analyzed-call webhook records actual minutes. This protects concurrent starts against the reserved budget, but it is **not yet a provider-enforced maximum call duration**; before launch, configure and verify a provider-side call-duration cap and test over-limit behavior. Calls whose final analysis webhook never arrives remain reserved for investigation rather than silently freeing potentially consumed minutes.

Provider credentials being present is not proof that the provider has approved the account or that a real integration works. The platform must show these as separate states: **missing credentials**, **credentials present**, **external approval required**, **staging verified**, and **production verified**.

## 3. Recommended owner setup order

1. Secure the production domain, owner identity, MFA and application encryption key.
2. Establish the AI runtime account, add conservative spend limits and verify a real staging request.
3. Establish private object storage and verify the complete file lifecycle.
4. Complete Meta business/app approval and test WhatsApp and Instagram.
5. Verify the email domain and test inbound/outbound email.
6. Provision Retell and a phone number; test inbound/outbound voice and webhook delivery.
7. Complete Paddle merchant onboarding and payout eligibility. Do not activate checkout before approval.
8. Configure the production scheduler/queue and verify workers at the required cadence.
9. Configure the external scheduler for `GET /api/cron/dispatch` every minute, using the `CRON_SECRET` bearer header; verify worker results and alerting.
10. Run the full synthetic-data staging acceptance suite, security checks, backup restore and billing lifecycle tests.
11. Enable production gradually with tenant-level limits, alerts, kill switches and rollback readiness.

## 4. Payment and commercial launch gates

- **Adapter status:** checkout creation and webhook signature verification pass through a provider-neutral `BillingProviderAdapter` contract (plan and interval types are provider-independent); Paddle is the only enabled implementation. Checkout readiness requires Paddle API key + client token plus a configured price ID for the selected plan and billing interval, while webhook readiness independently requires the webhook secret. Provider-specific event normalization and ledger reconciliation still live in the Paddle webhook route; Stripe remains disabled until its checkout, event mapping, customer/subscription mapping, idempotency, refunds, and lifecycle tests are implemented. Subscription, transaction, and adjustment event interpretation and persistence still use the Paddle-specific webhook route. Stripe is not selectable and must not be enabled until its checkout, normalized event mapping, customer/subscription mapping, idempotency, refunds, and lifecycle tests are implemented.
- Keep billing provider-neutral at the product boundary: normalized customers, subscriptions, invoices, transactions, adjustments, webhook idempotency and lifecycle states must not depend on Paddle-specific identifiers in customer-facing UI. Paddle remains the first integration; Stripe is a planned additional adapter, not an enabled provider.
- When Stripe is added, use a separate Stripe customer/subscription mapping and signed webhook event ledger; never reuse Paddle IDs or secrets. Both providers must feed the same normalized entitlement and billing-history services.

- Proposed plans and prices in the product blueprint are planning values, not live checkout prices.
- Keep paid checkout disabled until the merchant account is approved and all configured prices are verified from Paddle.
- Do not represent Stripe as directly available to an Algerian legal entity unless Stripe's current country eligibility and the owner's actual legal setup support it. Stripe remains a future provider until eligibility, merchant onboarding and payout capability are verified.
- Do not use an invented foreign address, entity or bank account to bypass provider eligibility.
- Show the trial end date, first charge date, renewal amount, billing cadence and cancellation route before a customer confirms checkout.
- Meter platform usage and provider pass-through costs separately. Never promise unlimited costly AI, voice or messaging on a fixed subscription.

## 5. Customer experience contract

A customer should only need to:
1. Create an account and workspace.
2. Choose a plan and pay (or start the clearly disclosed trial).
3. Select a ready-made AI employee or template.
4. Connect supported business resources through guided, in-product authorization where needed.
5. Use the product.

Customers must not need to:
- Create Meta, email, AI model, telephony, storage or payment-provider developer accounts.
- Find or paste API keys.
- Configure webhooks, cron jobs, databases, queues, DNS records or environment variables.
- Understand internal agent orchestration or database concepts.

Where a customer must authorize their own business channel/account (for example, their WhatsApp or Instagram business identity), provide a guided OAuth/Embedded Signup flow with clear permissions and health checks. That is business authorization, not technical setup.

## 6. Exact owner environment variable names

Configure these in the Vercel project environment settings (Preview and Production separately). Never put secret values in source control, screenshots, support tickets or customer-visible settings.

| Purpose | Variable names |
|---|---|
| Platform owner allowlist | `AIW_PLATFORM_OWNER_USER_IDS` or verified `AIW_PLATFORM_OWNER_EMAILS` |
| AI Gateway | `NEON_AI_GATEWAY_TOKEN`, `NEON_AI_GATEWAY_BASE_URL`, `NEON_AI_GATEWAY_CREDITS_READY`, `AI_GATEWAY_BILLING_READY` |
| Secret encryption | `APP_ENCRYPTION_KEY` (64 hexadecimal characters) |
| Meta / WhatsApp / Instagram | `META_APP_ID`, `META_APP_SECRET`, `WHATSAPP_VERIFY_TOKEN`, `WHATSAPP_EMBEDDED_SIGNUP_CONFIG_ID` |
| Private S3-compatible storage | `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `AWS_ENDPOINT_URL_S3`, `AWS_REGION`, optional `AIW_KNOWLEDGE_BUCKET` |
| Email | `RESEND_API_KEY`, `RESEND_WEBHOOK_SECRET`, `RESEND_FROM_EMAIL` |
| Retell voice | `RETELL_API_KEY` |
| Paddle billing | `PADDLE_API_KEY`, `PADDLE_CLIENT_TOKEN`, `PADDLE_WEBHOOK_SECRET`, `PADDLE_ENVIRONMENT`, `PADDLE_PRICE_STARTER`, `PADDLE_PRICE_PRO`, `PADDLE_PRICE_BUSINESS`, `PADDLE_PRICE_STARTER_ANNUAL`, `PADDLE_PRICE_PRO_ANNUAL`, `PADDLE_PRICE_BUSINESS_ANNUAL` |
| Worker authentication | `CRON_SECRET` |
| Canonical public URL | `APP_BASE_URL` |

Use separate credentials for Preview and Production. Preview must point only to its isolated Neon Preview database and sandbox provider accounts. The application must never receive Production database credentials in Preview.

The owner diagnostics endpoint checks whether these required values are present and checks selected schema objects. It does not return their values. Setting a variable to a placeholder is not a valid configuration; provider handshakes and external approvals still have to pass.

## 7. Release decision

Do not declare AI Workforce launch-ready until:
- Every product-engineering item in section 1 is either complete or explicitly excluded from the launch scope.
- Every required external provider in section 2 is marked production-verified, or the corresponding feature is disabled and clearly labelled unavailable.
- Isolated staging E2E, security, billing, restore and operational recovery checks pass.
- The owner explicitly approves the Production release.

**Current state:** this checklist is a launch control document, not evidence that external accounts, approvals, secrets, production delivery or end-to-end tests have already been completed.


## Workspace invitation security
- Invitation links contain a cryptographically random bearer token; only its SHA-256 hash is stored.
- Redemption requires an authenticated account whose email matches the invitation and whose email has been verified by Neon Auth.
- Acceptance is atomic, tenant-bound, expires after seven days, cannot be used by another identity after acceptance, and cannot reactivate a suspended member.
- The Preview Neon Auth branch is configured to require email verification using OTP and to send verification codes on sign-up and sign-in. Configure equivalent verification and a verified production SMTP sender before launch.
- If `RESEND_API_KEY` and a verified `RESEND_FROM_EMAIL` are configured, the invitation API sends a one-time acceptance link through Resend with an idempotency key. If either setting is missing or delivery fails, the admin can copy/share the link manually. Delivery remains unverified until a real recipient inbox test passes.


## Isolated Preview database evidence (2026-12-04)
- The Preview branch was bootstrapped from a schema-only catalog snapshot of the production database. No production rows, customer records, credentials, or message contents were copied.
- All 36 repository migrations through `20270103_workspace_invitation_acceptance.sql`, plus `20270104_workflow_event_queue_rls.sql` and `20270105_billing_lifecycle_notifications.sql`, were applied to the isolated Preview branch.
- Catalog verification after the billing-notices migration reports 62 public tables, 62 RLS policies, and RLS enabled on 61 tables. The billing-notifications and billing-adjustments tables are FORCE RLS. Billing notices expose read-only tenant-scoped access to `aiw_app`; email queue state and Paddle adjustments are changed only through the intended worker/webhook paths.
- `voice_call_events` is intentionally not directly accessible to the application role; its ledger is accessed through restricted security-definer functions. The Preview runtime role has explicit privileges revoked on that table.
- The Preview runtime connection uses a dedicated `aiw_runtime` role scoped to the `public` schema, inherits `aiw_app` tenant policies, and has `BYPASSRLS=false`. Its `DATABASE_URL` is branch-scoped to `work/durable-orchestration-worker` in the separate Vercel Preview project.
- This proves schema bootstrap and role configuration only. It does not prove full browser E2E, every tenant-isolation scenario, external provider delivery, scheduled worker cadence, or production readiness.
- Production database, Production Vercel environment, and the live customer dataset were not modified.
- A controlled Preview build ran the complete Node test-file suite, including database-backed migration tests sequentially against a separate empty `aiw_migration_test` database on the disposable `migration-tests` Neon branch; all test files passed, followed by a successful Next.js build and TypeScript check.
- The temporary `MIGRATION_TEST_DATABASE_URL` Preview variable was blanked immediately after this one-off run so privileged test-branch credentials are not left available to application runtime. Future DB migration test runs require a deliberate re-enable for a controlled build.


- The new billing-notifications migration was applied only to the isolated Preview branch. Verification found zero workspaces/notifications in this schema-only environment, confirmed FORCE RLS and the single tenant-membership SELECT policy, confirmed the runtime app role cannot INSERT or UPDATE the table directly, and confirmed it can execute the idempotent materialization function. No customer rows were created.

- Paddle subscription webhook entitlement mapping was corrected so active/trialing/recovering subscriptions retain their mapped paid plan, while confirmed cancellation/expiry select the free plan even if the terminal event omits its price item. Refund and reversal events are accepted and normalized into the billing transaction ledger; raw webhook payloads are not persisted in the billing-event audit table.

- The billing email delivery migration was applied only to the isolated Preview branch. Verification confirmed six delivery-state columns, execute permissions for the application role on the claim/complete/retry functions, and a successful empty-queue claim. No profile or customer rows existed in this schema-only environment, and no email was sent.

- The Paddle adjustments migration was applied only to isolated Preview. Verification confirmed FORCE RLS on the adjustment ledger, application-role read permission, restricted execution of the transaction/subscription workspace resolver, and zero adjustment rows or resolver matches in the schema-only environment.

- **Latest validation boundary:** the successful Vercel Preview build and full test suite are for commit `792fe7f2dce23505236b74f55670dea348fcd662`. Subsequent Paddle entitlement, adjustment-ledger, billing email queue and paused-subscription guard changes are committed but have not yet received a fresh build. Vercel rejected another Preview deployment with HTTP 402 because the team reached its 100-deployments-per-day API limit (retry after 24 hours). The latest GitHub Actions attempt failed before reporting any job steps/logs. Do not treat the latest branch head as build-verified until CI or Preview build succeeds.

## Latest build failure diagnosis and correction (2026-12-04)
- The Preview build for commit `3225db4584cfcd86e9b30d1f7aae3e78265e5e20` reached the test suite and failed in `paddle-webhook-route.test.mjs`: the adjustment-event assertions over-escaped regular-expression patterns and therefore expected literal backslashes that are not present in the route source.
- Corrected those assertions to use explicit source-string inclusion checks for `adjustment.created`, `adjustment.updated`, the adjustment handler, the adjustment ledger and its tenant resolver. The correction is committed as `259bbc65b2fe4565cf0fe41cfc3b3a45138e3ceb`.
- The corrected commit has not yet received a new Preview deployment/build. GitHub Actions again failed before allocating a runner or exposing steps/logs. Do not treat this correction as build-verified until a subsequent Preview build or local CI run completes successfully.

## Unified worker dispatch coverage (2026-12-04)
- The authenticated `GET /api/cron/dispatch` now invokes seven workers: WhatsApp outbox, workflow events, scheduled workflows, hosted web-chat replies, agent orchestration, billing-notification materialization, and billing-notification email delivery.
- Expanded `cron-dispatch-migration.test.mjs` to assert authentication occurs before fan-out, all seven worker names and route paths are registered exactly once, concurrent fan-out and aggregate 200/503 behavior are present, responses are non-cacheable, and internal exception details are not returned.
- Added this worker list to the operational scheduler contract: the owner-operated external scheduler must call the dispatcher every minute with `Authorization: Bearer CRON_SECRET`. This is implementation coverage only; no external scheduler has been provisioned or cadence-tested yet.
- Latest code commits for this follow-up: `316a19630c1345fb7e061e101d3cf589ecefcc53` (dispatcher regression coverage) and `24839ae9d134d1d3e283a2279f544cde9ec28f80` (Paddle assertion correction). A fresh build is still blocked by Vercel's 100-deployments/day quota; no build-success claim is made.

## Paddle transaction event ordering hardening (2026-12-04)
- Transaction upsert now exposes its affected-row count. Checkout attempts are changed to paid/failed only when the transaction ledger accepted the incoming event; stale events rejected by the ledger are still audit-logged but cannot regress checkout state.
- Subscription `last_payment_at` now uses a monotonic `GREATEST` update so an older successful payment event cannot move the recorded last-payment time backwards.
- Added regression assertions to `paddle-webhook-route.test.mjs` for both protections. Commit: `ddacabf806261b47b4de46224513ecbc9406627c` (test), preceded by implementation commit `5bd461e328b16df29cc37e8e95da8fe0ea3efb04`.
- These are source-level regression tests and code changes; they remain unverified by a fresh full build until the Preview deployment quota is available again.


## Billing webhook tenant and stale-event isolation (2026-12-05)
- Paddle transaction and adjustment upserts now require the existing provider ledger row to belong to the same workspace as the incoming signed event before applying an update. A provider-ID conflict across workspaces is therefore rejected instead of mutating another tenant's financial record.
- A failed/past-due transaction event can move the subscription into recovery state only when the transaction ledger accepted that event under its own event-ordering guard. Stale transaction failures remain audit-visible but cannot independently regress subscription state.
- Added source-level regression assertions for workspace-bound transaction/adjustment conflicts and stale failed-transaction handling in `paddle-webhook-route.test.mjs`.
- Commits: `849992139247eaefc3e748fbad58eef4250b1712` and `81da6bf82ce2f2639b5ca187cc14181cde71643e` (implementation); `4b705d0b9abf71a7293db29b8e78cdee43da847d` and `72bd253165acc3b7910e7cfbf80678f2aa22ee89` (tests); `47aea08e18a23b5bfe34402e3b96d1046be2cd1c` (payment-provider documentation).
- Latest source-level checks confirm the guards and test assertions are present. No successful CI or Preview build has yet been observed for these latest commits; do not treat them as build-verified.


## Paddle webhook side-effect gating and CI runner status (2026-12-07)
- Successful as well as failed transaction events now update subscription payment state only when the billing transaction upsert accepted the event. The monotonic `GREATEST` timestamp remains in place, but a rejected stale or conflicting transaction cannot trigger any subscription payment side effect.
- Added a regression assertion covering both accepted-write gates. Implementation commit: `427479c8048083cad073254700183643e5951501`; test commit: `d5dbac9c0a2c40bef4d207ff1395390452300d3a`.
- The latest inspected GitHub Actions rerun for the preceding webhook test commit failed before runner allocation: job had `runner_id=0`, no runner name, and an empty steps array. This is an infrastructure/runner-start failure, not a reported test assertion failure. A separate Vercel Preview build subsequently verified runtime commit `d5dbac9c0a2c40bef4d207ff1395390452300d3a`, as recorded below.
- Launch checklist table formatting was also repaired so the authentication/AI rows and the voice prerequisite note render as valid Markdown table content.


## Latest verified Preview build (2026-12-07)
- Vercel Preview deployment `dpl_AY238KZXp9nsxfLeHXKjzj3HwTbx` completed with state `READY` for runtime commit `d5dbac9c0a2c40bef4d207ff1395390452300d3a` on `work/durable-orchestration-worker`.
- Build logs confirm Vercel ran `npm run build`, whose package script is `npm test && next build`; the build reached `Build Completed` and `Deployment completed`. This verifies the app's non-database test suite and Next.js build for that commit. Database-backed migration tests that require `MIGRATION_TEST_DATABASE_URL` were skipped in this deployment because that temporary variable was intentionally blanked; they still need a controlled run against the disposable migration-test branch. This is not a production deployment or an external-provider end-to-end test.
- The deployment URL is `https://ai-workforce-preview-2vlult3re-kacemmosbah8-7947s-projects.vercel.app`.
- A later docs-only commit repaired the launch checklist formatting. Production was not deployed or changed. GitHub Actions itself continues to fail before runner allocation (empty steps and `runner_id=0`), so Vercel Preview is the successful build evidence for the runtime commit above.
- The later documentation-only commits, most recently `7ed843f73be986b076289f90f46ee2931b985b9a`, are not part of that deployment; no runtime source changes were made after the verified runtime commit in this work segment.
