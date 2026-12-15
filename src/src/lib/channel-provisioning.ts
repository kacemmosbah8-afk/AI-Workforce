export type ProvisionableChannel = "email" | "instagram";

type Environment = Record<string, string | undefined>;

export function parseProviderEmail(value: string | undefined): string {
  const raw = value?.trim() || "";
  const match = raw.match(/<([^<>]+)>/);
  const address = (match?.[1] || raw).trim().toLowerCase();
  return /^\S+@\S+\.\S+$/.test(address) ? address : "";
}

export function emailProvisioningReadiness(env: Environment = process.env) {
  const sender = parseProviderEmail(env.RESEND_FROM_EMAIL);
  const senderDomain = sender.split("@")[1] || "";
  const inboundDomain = (env.RESEND_INBOUND_DOMAIN || "").trim().toLowerCase().replace(/^@/, "");
  const checks = [
    ["RESEND_API_KEY", Boolean(env.RESEND_API_KEY?.trim())],
    ["RESEND_WEBHOOK_SECRET", Boolean(env.RESEND_WEBHOOK_SECRET?.trim())],
    ["RESEND_FROM_EMAIL", Boolean(sender)],
    ["RESEND_INBOUND_DOMAIN", Boolean(inboundDomain)],
    ["RESEND_SENDING_DOMAIN_VERIFIED", env.RESEND_SENDING_DOMAIN_VERIFIED?.trim().toLowerCase() === "true"],
    ["RESEND_INBOUND_ENABLED", env.RESEND_INBOUND_ENABLED?.trim().toLowerCase() === "true"],
    ["RESEND_SMOKE_TEST_PASSED", env.RESEND_SMOKE_TEST_PASSED?.trim().toLowerCase() === "true"],
  ] as const;
  const missing: string[] = checks.filter(([, ready]) => !ready).map(([name]) => name);
  const domainMatches = Boolean(senderDomain && inboundDomain && senderDomain === inboundDomain);
  if (!domainMatches) missing.push("RESEND_FROM_EMAIL_AND_INBOUND_DOMAIN_MUST_MATCH");
  return {
    configured: missing.length === 0,
    missing,
    senderDomain,
    inboundDomain,
  };
}

export function validateProvisionableAccount(
  channel: ProvisionableChannel,
  externalAccountId: string,
): boolean {
  if (channel === "email") {
    const value = externalAccountId.trim().toLowerCase();
    return /^\S+@\S+\.\S+$/.test(value) && value.length <= 254;
  }
  return /^\d{5,32}$/.test(externalAccountId.trim()) || /^pending:[0-9a-f-]{36}$/i.test(externalAccountId.trim());
}
