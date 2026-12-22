# AI Workforce — Platform Environment Setup

This is the platform-owner setup checklist. Customers must not be asked to paste API keys, database URLs, webhooks, or provider credentials into their workspace.

## Rules

- Add secrets only to Vercel Project → Settings → Environment Variables.
- Use encrypted/sensitive variables for every secret. Never commit .env.local.
- Set credentials for Preview first and verify the provider sandbox. Promote the same reviewed configuration to Production only during an approved release.
- The app must use the least-privilege Neon runtime role (aiw_app) through DATABASE_URL, not a database-owner connection.
- Keep all customer provider tokens encrypted in Neon; never store them in Vercel environment variables.
- Do not mark a provider connected until its server-to-server handshake succeeds.

## Platform owner access

The provider-readiness endpoint exposes platform-wide integration status and must never be available to ordinary workspace owners. Configure `AIW_PLATFORM_OWNER_USER_IDS` with the comma-separated Neon Auth user IDs of platform operators (preferred), or `AIW_PLATFORM_OWNER_EMAILS` with verified operator emails. If neither list matches the signed-in user, the endpoint fails closed with 403. Do not use customer workspace roles as a substitute for platform-owner authorization.

## Restricted platform administration database

Cross-workspace provisioning and the scheduled Instagram token-refresh worker use a dedicated Neon login role through `AIW_PLATFORM_DATABASE_URL`, never the normal `DATABASE_URL`. The role needs `BYPASSRLS` to operate across customer workspaces, but its object and column grants are deliberately narrow. It must not be a database owner or a member of `neon_superuser`.

Create the role in Neon role management as a login role scoped to the `neondb` database and `public` schema. If using SQL, create it with a unique strong password and `BYPASSRLS`; never paste the password into chat or commit it. Before granting access, revoke schema-wide table and sequence privileges, then grant only the following surface. Migration `20270114_instagram_token_refresh.sql` applies these grants when the role exists.

```sql
REVOKE ALL PRIVILEGES ON ALL TABLES IN SCHEMA public FROM aiw_platform_admin;
REVOKE ALL PRIVILEGES ON ALL SEQUENCES IN SCHEMA public FROM aiw_platform_admin;
REVOKE CREATE ON SCHEMA public FROM aiw_platform_admin;
GRANT USAGE ON SCHEMA public TO aiw_platform_admin;
ALTER ROLE aiw_platform_admin BYPASSRLS;
ALTER ROLE aiw_platform_admin SET statement_timeout = '30s';
ALTER ROLE aiw_platform_admin SET lock_timeout = '5s';
ALTER ROLE aiw_platform_admin SET idle_in_transaction_session_timeout = '15s';

-- Read-only platform provisioning context and plan limits.
GRANT SELECT (id, name, slug, deleted_at, plan_key, created_at)
  ON public.workspaces TO aiw_platform_admin;
GRANT SELECT (id, workspace_id, name, status, current_version_id, deleted_at, created_at)
  ON public.agents TO aiw_platform_admin;
GRANT SELECT (plan_key, limits, is_active) ON public.plans TO aiw_platform_admin;
GRANT SELECT (workspace_id, status) ON public.subscriptions TO aiw_platform_admin;
GRANT SELECT (workspace_id, metric_key, period_start, period_end, quantity)
  ON public.usage_records TO aiw_platform_admin;

-- Narrow channel provisioning writes; no DELETE privileges.
GRANT SELECT (workspace_id, channel, external_account_id, id, status, display_name, credential_metadata, connected_at)
  ON public.channel_accounts TO aiw_platform_admin;
GRANT INSERT (workspace_id, channel, display_name, external_account_id, status, credential_metadata, connected_at, updated_at)
  ON public.channel_accounts TO aiw_platform_admin;
GRANT UPDATE (display_name, status, credential_metadata, connected_at, updated_at)
  ON public.channel_accounts TO aiw_platform_admin;
GRANT SELECT (workspace_id, agent_id, channel_account_id, is_enabled)
  ON public.agent_channels TO aiw_platform_admin;
GRANT INSERT (workspace_id, agent_id, channel_account_id, is_enabled)
  ON public.agent_channels TO aiw_platform_admin;
GRANT UPDATE (is_enabled) ON public.agent_channels TO aiw_platform_admin;
GRANT SELECT (workspace_id, provider, external_account_id, status, config, connected_at, updated_at)
  ON public.integrations TO aiw_platform_admin;
GRANT INSERT (workspace_id, provider, status, external_account_id, config, connected_at)
  ON public.integrations TO aiw_platform_admin;
GRANT UPDATE (status, config, connected_at, updated_at)
  ON public.integrations TO aiw_platform_admin;
GRANT INSERT (workspace_id, actor_user_id, action, resource_type, resource_id, metadata)
  ON public.audit_logs TO aiw_platform_admin;

-- Instagram token refresh: encrypted envelope only; never grant key_version or plaintext.
GRANT SELECT (workspace_id, channel_account_id, encrypted_access_token, iv, auth_tag,
              expires_at, token_issued_at, refresh_lease_id, refresh_lease_expires_at)
  ON public.channel_credentials TO aiw_platform_admin;
GRANT UPDATE (encrypted_access_token, iv, auth_tag, expires_at, token_issued_at,
              refresh_lease_id, refresh_lease_expires_at, refresh_attempted_at,
              refresh_error, updated_at)
  ON public.channel_credentials TO aiw_platform_admin;
GRANT SELECT (workspace_id, id, channel, external_account_id, status, credential_metadata)
  ON public.channel_accounts TO aiw_platform_admin;
GRANT UPDATE (status, credential_metadata, connected_at, updated_at)
  ON public.channel_accounts TO aiw_platform_admin;
GRANT SELECT (workspace_id, channel_account_id, is_enabled)
  ON public.agent_channels TO aiw_platform_admin;
GRANT UPDATE (is_enabled) ON public.agent_channels TO aiw_platform_admin;
```

The role can read only the encrypted Instagram token envelope and the metadata required to refresh it. It cannot read customer messages, contacts, knowledge files, billing secrets, or the other credential columns. It has no DELETE or TRUNCATE rights. The platform-owner API still checks the signed-in user against `AIW_PLATFORM_OWNER_USER_IDS` / `AIW_PLATFORM_OWNER_EMAILS`; database privileges do not replace that authorization.

Set the role's pooled connection string as the sensitive, Preview-only `AIW_PLATFORM_DATABASE_URL` variable for the development branch. Keep `DATABASE_URL` assigned to the separate tenant-scoped `aiw_app` role. After setup, verify the owner console can list workspaces and provision a test channel, while SELECT from `messages`, `contacts` and `agent_knowledge` is denied.

## Environment variables

| Variable | Required for | Format / source |
|---|---|---|
| DATABASE_URL | All application data | Neon pooled connection string using aiw_app |
| NEON_AUTH_BASE_URL | Login and sessions | Neon Auth endpoint |
| NEON_AUTH_COOKIE_SECRET | Session cookie protection | Random secret, at least 32 characters |
| NEON_AI_GATEWAY_BASE_URL | AI Employee inference | Neon AI Gateway endpoint |
| NEON_AI_GATEWAY_TOKEN | AI Employee inference | Neon AI Gateway credential |
| NEON_AI_GATEWAY_CREDITS_READY | AI Employee inference readiness | Set to `true` only after verifying usable credits in the provider account |
| AI_GATEWAY_BILLING_READY | AI Gateway billing readiness | Set to `true` only after billing/usage limits are verified |
| AIW_PLATFORM_DATABASE_URL | Platform-owner cross-workspace provisioning | Dedicated server-only PostgreSQL role with BYPASSRLS and narrowly scoped grants; never the database-owner URL |
| AIW_PLATFORM_OWNER_USER_IDS | Platform owner console | Comma-separated Neon Auth user IDs; preferred allowlist |
| AIW_PLATFORM_OWNER_EMAILS | Platform owner console | Comma-separated verified owner emails; fallback allowlist |
| NEON_AI_MODEL | Default model | Default: gpt-5-mini |
| APP_ENCRYPTION_KEY | Encrypting tenant provider credentials | Exactly 64 hex characters (32 random bytes) |
| INSTAGRAM_APP_ID | Instagram Business Login | Instagram product App ID from Meta's Instagram API setup |
| INSTAGRAM_APP_SECRET | Instagram Business Login code/token exchange | Instagram product App Secret; server-only |
| INSTAGRAM_REDIRECT_URI | Instagram Business Login callback | Exact HTTPS URL: https://YOUR_APP_DOMAIN/api/integrations/instagram/callback; register the same URL in Meta |
| INSTAGRAM_VERIFY_TOKEN | Optional separate Instagram webhook verification | Random high-entropy value; defaults to WHATSAPP_VERIFY_TOKEN when blank |
| META_APP_ID | WhatsApp Embedded Signup v4 | Meta App ID |
| META_APP_SECRET | WhatsApp token exchange and webhook signature verification | Meta App Secret |
| WHATSAPP_EMBEDDED_SIGNUP_CONFIG_ID | WhatsApp customer onboarding | Facebook Login for Business configuration ID using Embedded Signup v4 |
| WHATSAPP_VERIFY_TOKEN | Meta webhook verification | Random high-entropy string chosen by platform owner |
| RESEND_API_KEY | Platform-managed Email delivery and inbound retrieval | Resend API key; server-only |
| RESEND_WEBHOOK_SECRET | Signed Email event processing | Svix signing secret for the Resend webhook |
| RESEND_FROM_EMAIL | Workspace Email sender identity | Sender address on the verified sending domain |
| RESEND_INBOUND_DOMAIN | Workspace Email receiving aliases | Receiving domain configured in Resend; must match the sender domain in this implementation |
| RESEND_SENDING_DOMAIN_VERIFIED | Email provisioning gate | Set true only after Resend confirms the sending domain is verified |
| RESEND_INBOUND_ENABLED | Email provisioning gate | Set true only after inbound receiving and the signed webhook destination are configured |
| RESEND_SMOKE_TEST_PASSED | Email provisioning gate | Set true only after real outbound, inbound and signed webhook smoke tests pass |
| META_GRAPH_API_VERSION | Meta Graph API calls | Current supported version; default v27.0 |
| AWS_ACCESS_KEY_ID | Private knowledge-file storage | Neon Object Storage S3 access key |
| AWS_SECRET_ACCESS_KEY | Private knowledge-file storage | Neon Object Storage S3 secret |
| AWS_ENDPOINT_URL_S3 | Private knowledge-file storage | Neon Object Storage S3 endpoint |
| AWS_REGION | Private knowledge-file storage | Current bucket region, currently us-east-2 |
| AIW_KNOWLEDGE_BUCKET | Private knowledge-file storage | Bucket name |
| RETELL_API_KEY | Voice calling | Retell API key |
| CRON_SECRET | Scheduled reports and internal cron endpoints | Random high-entropy bearer secret |

## Paddle Billing variables

| Variable | Required for | Format / source |
|---|---|---|
| PADDLE_API_KEY | Server-side transactions and customer portal | Paddle API key with transaction write, price read and customer portal session write permissions |
| PADDLE_CLIENT_TOKEN | Paddle.js checkout overlay | Paddle client-side token (safe to expose to authenticated customers) |
| PADDLE_WEBHOOK_SECRET | Verifying subscription events | Secret key for the specific Paddle notification destination |
| PADDLE_ENVIRONMENT | Selecting Paddle API | sandbox for testing, production after Paddle approval |
| PADDLE_PRICE_STARTER | Starter checkout | Paddle recurring monthly price ID (pri_…) |
| PADDLE_PRICE_PRO | Pro checkout | Paddle recurring monthly price ID (pri_…) |
| PADDLE_PRICE_BUSINESS | Business checkout | Paddle recurring monthly price ID (pri_…) |

### Paddle sandbox setup

1. Create a Paddle sandbox account and complete seller verification.
2. Create three products: Starter, Pro and Business. Add a recurring monthly price to each product and copy each price ID into the matching PADDLE_PRICE_* variable.
3. Create a Paddle API key with transaction write, price read and customer portal session write permissions.
4. Create a client-side token for Paddle.js.
5. Create a notification destination pointing to https://YOUR_APP_DOMAIN/api/webhooks/paddle. Subscribe to subscription.created, subscription.activated, subscription.trialing, subscription.updated, subscription.past_due, subscription.canceled, subscription.paused, subscription.resumed, transaction.completed, transaction.paid, transaction.payment_failed, transaction.past_due, transaction.canceled and transaction.updated.
6. Copy the notification destination secret into PADDLE_WEBHOOK_SECRET.
7. Set PADDLE_ENVIRONMENT=sandbox and test a complete checkout and subscription lifecycle before switching to production.
8. When switching to production, replace the API key, client token, webhook secret and all three price IDs with their production equivalents together.

Paddle is the current billing adapter. Start with a Paddle sandbox account, create recurring monthly prices for the three paid tiers, then add the corresponding price IDs. The platform uses Paddle Checkout for payment collection and Paddle's hosted customer portal for subscription changes, invoices, payment methods and cancellations. Paid checkout remains disabled until the matching price IDs, API key, client token and signed webhook destination are configured and tested.

## Current integration readiness

The Preview environment and Neon Preview branch were inspected without exposing secret values. The following items remain:

- **Platform owner access:** the restricted Preview database role and `AIW_PLATFORM_DATABASE_URL` are configured, but neither `AIW_PLATFORM_OWNER_USER_IDS` nor `AIW_PLATFORM_OWNER_EMAILS` is present. Add the platform operator's Neon Auth user ID (preferred) or verified email before using the owner provisioning API.
- **Instagram:** `INSTAGRAM_APP_ID`, `INSTAGRAM_APP_SECRET` and `INSTAGRAM_REDIRECT_URI` are not configured in Preview. OAuth and daily token-refresh code are present, but a real account cannot authorize until the platform Meta app credentials, redirect URI and advanced messaging access are ready.
- **Email:** Resend API/webhook credentials and sender/inbound domain verification settings are not configured in Preview. Email must remain pending until real send, receive and signed-webhook smoke tests pass.
- **Scheduled workers:** `CRON_SECRET` exists as a sensitive Preview variable and the Instagram cron route is scheduled. Its value is masked, so confirm it is non-empty in Vercel before expecting scheduled execution.
- **Encryption:** `APP_ENCRYPTION_KEY` exists as a sensitive Preview variable. Its value is masked, so confirm it is exactly 64 hexadecimal characters before attempting OAuth token storage.
- **Neon AI Gateway:** readiness flags indicate that credits/billing are not ready. Verify the token and fund the account before setting either readiness flag to `true`.
- **Neon Auth:** the Auth endpoint is present; verify the cookie secret before expecting sign-in to work.
- **Meta / WhatsApp:** add App ID, App Secret, Embedded Signup v4 configuration ID and webhook verify token. The current project environment only has the Graph API version value.
- **Knowledge storage:** endpoint and region are present; add the S3 access key and secret and confirm the bucket exists.
- **Voice:** add the Retell API key and configure a Retell agent/number for each employee that will place or receive calls.
- **Billing:** Paddle checkout, signature verification, subscription event persistence and plan entitlement foundations are implemented in the development branch. Add the Paddle API key, client token, webhook secret and three paid-plan price IDs; then run sandbox checkout, renewal, failed-payment, cancellation and customer-portal tests before enabling paid checkout.

## Platform-managed Email provisioning

1. Configure RESEND_API_KEY and RESEND_WEBHOOK_SECRET only in the Vercel server environment.
2. Verify the sender domain in Resend and configure inbound receiving for the matching domain.
3. Create a Resend webhook pointing to https://YOUR_APP_DOMAIN/api/webhooks/email and subscribe to email.received plus outbound delivery events.
4. Send a real outbound test, receive a real inbound email, and confirm the signed webhook is accepted and routed to the correct test workspace.
5. Only then set RESEND_SENDING_DOMAIN_VERIFIED=true, RESEND_INBOUND_ENABLED=true and RESEND_SMOKE_TEST_PASSED=true in the Preview environment.
6. Use the Platform Owner → Integrations → Provision a customer channel panel to assign a unique address on that domain to a saved AI employee. Customers do not enter provider keys or webhook details.

The three true/false flags are owner attestations, not automatic Resend API checks. Never set them from environment-variable presence alone. The provisioning endpoint refuses Email activation until all prerequisites are explicitly confirmed. It stores only the address and non-secret setup metadata.

## Instagram provisioning status

The Platform Owner panel can reserve a professional Instagram account ID against a workspace and AI employee, but it deliberately leaves the account pending and the assignment disabled. The branch implements Instagram Business Login OAuth and encrypted long-lived token storage. A daily token-refresh worker claims due credentials with a five-minute lease, refreshes only tokens that are at least 24 hours old and still valid, verifies the returned account identity, and stores the new encrypted token and expiry. The worker uses AIW_PLATFORM_DATABASE_URL with narrowly scoped grants; it never writes token plaintext to logs. If refresh fails near expiry, the account is returned to pending and its AI employee assignment is disabled so an owner/admin must reconnect. The daily schedule is /api/cron/instagram-token-refresh. This automation is configured in the isolated Preview environment: migration 20270114 is applied, the restricted platform DB role and Preview-only AIW_PLATFORM_DATABASE_URL are installed, and CRON_SECRET is present. A real token refresh remains unverified until Meta app credentials and an Instagram professional account are connected.

## Instagram Business Login setup

1. In the platform's Meta app, add the Instagram product and enable **API setup with Instagram Business Login**.
2. In the Instagram Business Login settings, register the exact redirect URI configured as `INSTAGRAM_REDIRECT_URI`: `https://YOUR_APP_DOMAIN/api/integrations/instagram/callback`.
3. Add the Instagram product's App ID and App Secret to Vercel Preview as `INSTAGRAM_APP_ID` and `INSTAGRAM_APP_SECRET`. Keep them server-only; do not expose them through `NEXT_PUBLIC_*`.
4. Request and obtain the required production/advanced access for `instagram_business_basic` and `instagram_business_manage_messages`. The connected account must be an Instagram Professional account (Business or Creator).
5. In the Meta App Dashboard, configure the Instagram Webhooks product and subscribe the app to the messaging fields required by Instagram Messaging. Meta's documentation notes that Instagram webhook field subscriptions are configured in the App Dashboard; a customer OAuth token alone does not prove webhook delivery.
6. Configure the Instagram webhook callback at https://YOUR_APP_DOMAIN/api/webhooks/meta and subscribe to the Instagram messages field in the Meta App Dashboard. The webhook validates Instagram payload signatures with INSTAGRAM_APP_SECRET (falling back to META_APP_SECRET); set INSTAGRAM_VERIFY_TOKEN if a separate verification token is desired.
7. The platform owner reserves Instagram for a workspace and assigns an AI employee. The workspace owner/admin then clicks **Connect Instagram** and approves the Meta consent screen. No Instagram password, account ID or provider key is entered into AI Workforce.
8. The callback exchanges the authorization code, obtains and verifies a long-lived token and stores it encrypted in `channel_credentials`. OAuth state is random, hashed in the database, bound to the workspace/user/account, expires after 10 minutes and is single-use.
9. The channel intentionally remains `pending` and the AI employee assignment remains disabled after OAuth. The Instagram Send API adapter uses `graph.instagram.com`; do not enable messaging until the webhook reaches the Preview endpoint and real inbound/outbound smoke tests pass.

10. The daily `/api/cron/instagram-token-refresh` worker checks tokens expiring within 14 days. It uses a row-level lease with `FOR UPDATE SKIP LOCKED` to prevent duplicate concurrent refreshes, and refreshes only when the token is at least 24 hours old and has not expired. After refresh it calls `/me` and verifies the returned Instagram user ID before replacing the encrypted token.
11. Apply migration `20270114_instagram_token_refresh.sql` to Preview and ensure the restricted `aiw_platform_admin` role has the additional column-level grants in the platform database section. The role must remain unable to read customer messages, contacts or conversation data.
12. If a refresh fails while the token is within 48 hours of expiry, the worker leaves the account pending, disables its employee assignment and records only a generic error code. The account owner/admin must reconnect through OAuth.

The current implementation uses Instagram Login directly (`instagram.com/oauth/authorize`, `api.instagram.com/oauth/access_token`, and `graph.instagram.com` token/profile endpoints). This is the newer Instagram Login model; Meta's changelog says it does not require a linked Facebook Page and uses the `instagram_business_basic` and `instagram_business_manage_messages` permission names. See <https://developers.facebook.com/docs/instagram/platform/instagram-api/changelog/>.

## Meta App setup for WhatsApp Embedded Signup v4

1. The platform business must be approved as a Meta Tech Provider or Solution Partner.
2. Create a Facebook Login for Business configuration with Embedded Signup v4 and the WhatsApp Cloud API product.
3. Enable the required advanced access permissions: whatsapp_business_management and whatsapp_business_messaging.
4. Add the production and preview application domains to Meta's allowed domains and valid OAuth redirect/domain settings, with HTTPS enabled.
5. Subscribe the Meta app to the WhatsApp messages and account_update webhook fields.
6. Set the webhook callback to https://YOUR_APP_DOMAIN/api/webhooks/whatsapp and use the exact same WHATSAPP_VERIFY_TOKEN value in Meta.
7. Complete Meta App Review / business verification and test with a business number before enabling customer onboarding.

The customer flow is designed to be non-technical: select an AI employee, sign in to Meta in the embedded flow, and enter the six-digit WhatsApp two-step verification PIN. The platform exchanges the temporary code server-side, subscribes the WABA, registers the number, encrypts the business token, and links the number to the selected employee.

## Secret generation

Generate values locally or in a trusted secret manager. Do not paste secret values into chat or commit them to Git.

- APP_ENCRYPTION_KEY: 32 cryptographically random bytes encoded as lowercase hex (64 characters).
- NEON_AUTH_COOKIE_SECRET: at least 32 cryptographically random bytes, encoded as base64url.
- CRON_SECRET and WHATSAPP_VERIFY_TOKEN: at least 32 cryptographically random bytes, encoded as base64url.

## Release gate

Before enabling Production:
- all required variables exist in the intended Vercel environment;
- the Neon runtime role can access only tenant-authorized data;
- login and workspace creation pass end-to-end tests;
- AI Gateway live inference and evaluator calls pass with funded credits;
- Meta Embedded Signup v4, WABA subscription, phone registration, signed webhooks, inbound/outbound messages and reconnect flows pass;
- private file upload, retrieval and deletion pass against the configured bucket;
- voice provider sandbox tests pass;
- billing provider checkout, signed webhook replay, cancellation, failed-payment recovery and entitlement enforcement pass;
- CI, database migrations, tenant isolation, rollback, and staging E2E checks pass.

A green build alone is not a production-readiness signal.
