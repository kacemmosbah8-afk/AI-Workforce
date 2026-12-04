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
- [ ] Complete subscription lifecycle: trial reminders, payment failures, retry/grace policy, cancellation, restoration, refunds and webhook replay/idempotency.
- [ ] Complete owner operations: provider readiness, safe secret management, usage/cost reconciliation, queue health, failed-job recovery, tenant support and audit logs.
- [ ] Complete security, abuse prevention, rate limits, data retention/export/deletion, backups and restore drills.
- [ ] Complete accessibility, responsive design, empty/error/loading states, onboarding guidance and customer support surfaces.
- [ ] Run isolated Preview integration and end-to-end tests with synthetic data. Never use Production data to seed Preview.
- [ ] Verify scheduled workers run at the required cadence. A daily Hobby cron is not a substitute for near-real-time queue processing.

## 2. Owner prerequisites: external accounts and credentials

Only the platform owner supplies these. Customers should not be asked to create provider accounts or paste API keys.

| Capability | Owner needs to provide | External verification before launch |
|---|---|---|
| AI runtime | AI Gateway credentials and funded account (or selected model-provider credentials) | Successful staging inference, enabled models, spend caps and rate limits |
| Secret encryption | Strong application encryption key | Rotation/recovery procedure and encrypted-secret round-trip test |
| WhatsApp | Meta Business/app, app secret, verify token, Embedded Signup configuration | Business verification, app review, messaging permissions, approved test number, webhook verification |
| Instagram | Meta app and authorized professional Instagram account | Messaging permission approval, account authorization and inbound/outbound test |
| Email | Resend API key and webhook signing secret | Verified sending domain, inbound receiving domain, SPF/DKIM/DMARC, signed inbound webhook and delivery test |
| Voice | Retell API key and funded/approved account | Eligible phone number, inbound/outbound permissions, webhook signature test and real call test |
| Knowledge storage | Private S3-compatible bucket credentials, endpoint and region | Private access, encryption, lifecycle/retention, upload/download/delete test |
| Payments | Paddle API key, client token, webhook secret and six recurring monthly/annual price IDs | Merchant approval and payout eligibility, sandbox checkout, card-required 7-day trial, renewal, cancellation, failed payment and replay tests |
| Public application | Production domain and canonical app URL | HTTPS, DNS, callback URLs, email links and domain ownership |
| Background processing | CRON_SECRET and reliable scheduler/queue trigger | Authenticated worker invocation, retries, concurrency, alerting and recovery |
| Operations | Owner/admin identity and support contact | MFA, recovery route, incident contact and access review |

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
9. Run the full synthetic-data staging acceptance suite, security checks, backup restore and billing lifecycle tests.
10. Enable production gradually with tenant-level limits, alerts, kill switches and rollback readiness.

## 4. Payment and commercial launch gates

- Proposed plans and prices in the product blueprint are planning values, not live checkout prices.
- Keep paid checkout disabled until the merchant account is approved and all configured prices are verified from Paddle.
- Do not represent Stripe as directly available to an Algerian legal entity unless Stripe's current country eligibility and the owner's actual legal setup support it.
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

## 6. Release decision

Do not declare AI Workforce launch-ready until:
- Every product-engineering item in section 1 is either complete or explicitly excluded from the launch scope.
- Every required external provider in section 2 is marked production-verified, or the corresponding feature is disabled and clearly labelled unavailable.
- Isolated staging E2E, security, billing, restore and operational recovery checks pass.
- The owner explicitly approves the Production release.

**Current state:** this checklist is a launch control document, not evidence that external accounts, approvals, secrets, production delivery or end-to-end tests have already been completed.
