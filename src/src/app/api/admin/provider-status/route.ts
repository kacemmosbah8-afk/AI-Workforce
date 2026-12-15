import { auth } from "@/lib/auth/server";
import { isPlatformOwner } from "@/lib/platform-owner";
import { pool } from "@/lib/db";

export const runtime = "nodejs";
const headers = { "Cache-Control": "private, no-store" };

function configured(name: string) {
  const value = process.env[name]?.trim() || "";
  if (!value) return false;
  if (name === "NEON_AI_GATEWAY_CREDITS_READY" || name === "AI_GATEWAY_BILLING_READY" || name === "RESEND_SENDING_DOMAIN_VERIFIED" || name === "RESEND_INBOUND_ENABLED" || name === "RESEND_SMOKE_TEST_PASSED") return value.toLowerCase() === "true";
  if (name === "APP_ENCRYPTION_KEY") return /^[a-f0-9]{64}$/i.test(value);
  if (name === "RESEND_FROM_EMAIL") return /^\s*(?:[^<>]*<)?[^<>\s]+@[^<>\s]+\.[^<>\s]+>?\s*$/.test(value);
  if (name === "RESEND_INBOUND_DOMAIN") return /^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$/i.test(value);
  if (name === "AIW_PLATFORM_DATABASE_URL") return /^postgres(?:ql)?:\/\//i.test(value);
  if (name === "INSTAGRAM_REDIRECT_URI") {
    try { const url = new URL(value); return url.protocol === "https:" || (url.protocol === "http:" && ["localhost","127.0.0.1"].includes(url.hostname)); }
    catch { return false; }
  }
  if (name.startsWith("PADDLE_PRICE_")) return /^pri_[a-z0-9]{20,40}$/i.test(value);
  if (name === "PADDLE_ENVIRONMENT") return ["sandbox", "production"].includes(value);
  if (name === "NEON_AI_GATEWAY_BASE_URL" || name === "AWS_ENDPOINT_URL_S3") {
    try { return new URL(value).protocol === "https:"; } catch { return false; }
  }
  return true;
}


const externalRequirements: Record<string, string[]> = {
  meta: [
    "Complete Meta Business verification and required app review.",
    "Obtain production WhatsApp and Instagram messaging permissions.",
    "Verify Embedded Signup, webhook subscriptions and a real customer-owned test number/account.",
  ],
  instagram: [
    "Configure Instagram Business Login and request instagram_business_basic plus instagram_business_manage_messages advanced access.",
    "Subscribe the app to Instagram messaging webhooks in the Meta App Dashboard and verify a real inbound webhook.",
    "Complete real outbound and inbound messaging smoke tests before enabling an AI employee.",
  ],
  email: [
    "Verify the production sending domain and configure inbound receiving.",
    "Send and receive a signed webhook test using a real mailbox.",
  ],
  voice: [
    "Confirm Retell account approval, funded balance and outbound/inbound calling permissions.",
    "Provision and test an eligible phone number and verify signed webhook delivery.",
  ],
  billing: [
    "Complete Paddle merchant onboarding and confirm payouts for the legal entity.",
    "Create and verify all six monthly/annual recurring prices with a seven-day card-required trial.",
    "Run sandbox checkout, trial conversion, cancellation, failed-payment and webhook-replay tests.",
  ],
  ai_runtime: [
    "Confirm the AI Gateway account is funded and a real staging inference request succeeds.",
    "Set provider spend limits and verify model availability for the selected regions.",
  ],
  storage: [
    "Verify the private bucket exists, encryption and lifecycle policies are enabled, and upload/download work.",
  ],
  scheduled_jobs: [
    "Configure a production scheduler and verify authenticated worker execution and retry behavior.",
  ],
};

const providers = [
  {
    key: "ai_runtime",
    name: "AI runtime",
    env: ["NEON_AI_GATEWAY_TOKEN", "NEON_AI_GATEWAY_BASE_URL", "NEON_AI_GATEWAY_CREDITS_READY"],
    note: "Requires platform credentials and an owner-confirmed funded/usable AI Gateway account. A present token alone does not prove inference is available.",
  },
  {
    key: "encryption",
    name: "Secret encryption",
    env: ["APP_ENCRYPTION_KEY"],
    note: "Required to encrypt provider credentials at rest.",
  },
  {
    key: "meta",
    name: "Meta / WhatsApp",
    env: ["META_APP_ID", "META_APP_SECRET", "WHATSAPP_VERIFY_TOKEN", "WHATSAPP_EMBEDDED_SIGNUP_CONFIG_ID"],
    note: "Meta app review and WhatsApp Cloud API permissions are separate from Instagram Business Login. The shared webhook endpoint is /api/webhooks/meta; webhook signature verification uses META_APP_SECRET."
  },
  {
    key: "instagram",
    name: "Instagram Business Login",
    env: ["INSTAGRAM_APP_ID", "INSTAGRAM_APP_SECRET", "INSTAGRAM_REDIRECT_URI", "APP_ENCRYPTION_KEY"],
    note: "OAuth stores an encrypted long-lived token. The channel remains paused until app-level messaging webhooks, outbound sending and real staging tests are complete.",
  },
  {
    key: "storage",
    name: "Private knowledge storage",
    env: ["AWS_ACCESS_KEY_ID", "AWS_SECRET_ACCESS_KEY", "AWS_ENDPOINT_URL_S3", "AWS_REGION"],
    note: "AIW_KNOWLEDGE_BUCKET is optional and defaults to aiw-knowledge. The bucket must exist and be private.",
  },
  {
    key: "email",
    name: "Email delivery and inbound",
    env: ["RESEND_API_KEY", "RESEND_WEBHOOK_SECRET", "RESEND_FROM_EMAIL", "RESEND_INBOUND_DOMAIN", "RESEND_SENDING_DOMAIN_VERIFIED", "RESEND_INBOUND_ENABLED", "RESEND_SMOKE_TEST_PASSED"],
    note: "Requires a verified sending domain, a matching inbound receiving domain, owner-confirmed domain verification flags, a successful send/receive smoke test and a signed email.received webhook pointed at /api/webhooks/email.",
  },
  {
    key: "voice",
    name: "Retell voice",
    env: ["RETELL_API_KEY"],
    note: "Retell account approval, phone number provisioning and webhook configuration are external prerequisites.",
  },
  {
    key: "billing",
    name: "Paddle billing",
    env: ["PADDLE_API_KEY", "PADDLE_CLIENT_TOKEN", "PADDLE_WEBHOOK_SECRET", "PADDLE_PRICE_STARTER", "PADDLE_PRICE_PRO", "PADDLE_PRICE_BUSINESS", "PADDLE_PRICE_STARTER_ANNUAL", "PADDLE_PRICE_PRO_ANNUAL", "PADDLE_PRICE_BUSINESS_ANNUAL"],
    note: "PADDLE_ENVIRONMENT defaults to sandbox. Monthly and annual prices must each be recurring with a seven-day card-required free trial. Use production only after checkout, trial conversion, subscription lifecycle and webhook reconciliation pass staging tests.",
  },
  {
    key: "ai_gateway_billing",
    name: "AI Gateway billing readiness",
    env: ["AI_GATEWAY_BILLING_READY"],
    note: "Owner-confirmed billing/credit readiness for AI model usage. Keep false until funding and usage limits are verified in the provider account.",
  },
  {
    key: "scheduled_jobs",
    name: "Scheduled workers",
    env: ["CRON_SECRET"],
    note: "Protects workflow, report and retry workers invoked by the platform scheduler.",
  },
  {
    key: "public_url",
    name: "Public application URL",
    env: [],
    note: "Recommended for absolute callback, hosted channel and subscription URLs. Request origin and APP_BASE_URL fallbacks are available where supported.",
  },
] as const;

export async function GET() {
  const { data } = await auth.getSession();
  const user = data?.user;
  if (!isPlatformOwner(user)) {
    return Response.json(
      { error: "Platform owner access is required." },
      { status: user?.id ? 403 : 401, headers },
    );
  }

  let systemChecks: Array<{ key: string; name: string; status: string; detail: string }> = [];
  try {
    const result = await pool.query(`
      select
        to_regclass('public.workspaces')::text as workspaces,
        to_regclass('public.workspace_members')::text as workspace_members,
        to_regclass('public.agents')::text as agents,
        to_regclass('public.conversations')::text as conversations,
        to_regclass('public.messages')::text as messages,
        to_regclass('public.agent_orchestration_jobs')::text as orchestration_jobs,
        to_regclass('public.whatsapp_outbox')::text as messaging_outbox,
        to_regclass('public.provider_usage_events')::text as provider_usage_events,
        to_regclass('public.workflow_event_queue')::text as workflow_event_queue,
        current_user as database_role,
        coalesce((select rolbypassrls from pg_roles where rolname=current_user),false) as bypass_rls,
        case when to_regclass('public.workspaces') is not null then row_security_active('public.workspaces'::regclass) else false end as workspace_rls_active,
        case when to_regclass('public.workflow_event_queue') is not null then row_security_active('public.workflow_event_queue'::regclass) else false end as workflow_queue_rls_active,
        case when to_regclass('public.voice_call_events') is not null then has_table_privilege(current_user,'public.voice_call_events','SELECT') else false end as voice_event_ledger_access
    `);
    const row = result.rows[0] || {};
    const required = [
      ["workspaces", "Workspace database"],
      ["workspace_members", "Workspace membership"],
      ["agents", "AI employee records"],
      ["conversations", "Conversation storage"],
      ["messages", "Message storage"],
      ["orchestration_jobs", "Durable orchestration queue"],
      ["messaging_outbox", "Outbound message queue"],
      ["provider_usage_events", "Provider usage ledger"],
      ["workflow_event_queue", "Workflow event queue"],
    ] as const;
    systemChecks = [
      { key: "database", name: "Database connectivity", status: "ok", detail: "A live database query succeeded." },
      {
        key: "tenant_rls",
        name: "Runtime tenant isolation",
        status: !row.bypass_rls && row.workspace_rls_active && row.workflow_queue_rls_active && !row.voice_event_ledger_access ? "ok" : "warning",
        detail: "Database role " + String(row.database_role || "unknown") + (row.bypass_rls ? " can bypass row-level security." : " cannot bypass row-level security.") + (row.workspace_rls_active ? " Workspace RLS is active." : " Workspace RLS is not active.") + (row.workflow_queue_rls_active ? " Workflow queue RLS is active." : " Workflow queue RLS is not active.") + (row.voice_event_ledger_access ? " Direct voice event ledger access is unexpectedly granted." : " Direct voice event ledger access is denied."),
      },
      ...required.map(([key, name]) => ({
        key, name, status: row[key] ? "present" : "missing",
        detail: row[key] ? "Required database object is present." : "Required database object is missing; apply and verify the reviewed migration in the isolated environment.",
      })),
      {
        key: "worker_secret", name: "Worker authentication secret",
        status: configured("CRON_SECRET") ? "present" : "missing",
        detail: configured("CRON_SECRET") ? "Worker secret exists; external scheduler execution is not verified by this check." : "CRON_SECRET is missing.",
      },
      {
        key: "worker_cadence", name: "Background worker cadence",
        status: "warning",
        detail: "The repository currently schedules workers once daily between 07:00 and 07:25 UTC. This is a low-frequency fallback, not near-real-time processing. Configure and verify a supported external scheduler or higher-frequency production queue before launch.",
      },
    ];
  } catch {
    systemChecks = [{
      key: "database", name: "Database connectivity", status: "unavailable",
      detail: "The owner diagnostic query failed. Check database connectivity and server logs.",
    }];
  }

  return Response.json({
    system: {
      checks: systemChecks,
      ready_for_staging: systemChecks.every((check) => ["ok", "present"].includes(check.status)),
      checked_at: new Date().toISOString(),
      scope: "schema_and_connectivity_only",
    },
    providers: providers.map((provider) => {
      const missing = provider.env.filter((name) => !configured(name));
      return {
        key: provider.key,
        name: provider.name,
        configured: missing.length === 0,
        readiness: missing.length ? "credentials_missing" : "credentials_present_external_verification_required",
        missing,
        external_requirements: externalRequirements[provider.key] || [],
        note: provider.note,
      };
    }),
    checked_at: new Date().toISOString(),
    secrets_exposed: false,
  }, { headers });
}
