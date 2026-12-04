import { auth } from "@/lib/auth/server";
import { isPlatformOwner } from "@/lib/platform-owner";

export const runtime = "nodejs";
const headers = { "Cache-Control": "private, no-store" };

function configured(name: string) {
  const value = process.env[name]?.trim() || "";
  if (!value) return false;
  if (name === "NEON_AI_GATEWAY_CREDITS_READY" || name === "AI_GATEWAY_BILLING_READY") return value.toLowerCase() === "true";
  if (name === "APP_ENCRYPTION_KEY") return /^[a-f0-9]{64}$/i.test(value);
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
    note: "Meta app review, WhatsApp Cloud API permissions, Instagram Messaging permissions and professional-account authorization are separate provider approvals. The shared callback is /api/webhooks/meta.",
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
    env: ["RESEND_API_KEY", "RESEND_WEBHOOK_SECRET"],
    note: "Requires a verified sending domain, an inbound receiving domain and a signed email.received webhook pointed at /api/webhooks/email.",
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

  return Response.json({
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
