import { createHmac, timingSafeEqual } from "node:crypto";

export type PaddlePlanKey = "starter" | "pro" | "business";
export type PaddleBillingInterval = "month" | "year";
export type PaddleEnvironment = "sandbox" | "production";


export type PaddleTransactionStatus = "draft" | "ready" | "billed" | "paid" | "completed" | "failed" | "past_due" | "cancelled";

export function mapPaddleTransactionStatus(eventType: string, status: unknown): PaddleTransactionStatus | null {
  if (eventType === "transaction.payment_failed") return "failed";
  if (eventType === "transaction.past_due") return "past_due";
  if (eventType === "transaction.canceled") return "cancelled";
  if (eventType === "transaction.completed") return "completed";
  if (eventType === "transaction.paid") return "paid";
  if (eventType === "transaction.billed") return "billed";
  if (eventType === "transaction.ready") return "ready";
  if (eventType === "transaction.created") return "draft";
  if (["draft","ready","billed","paid","completed","failed","past_due"].includes(String(status))) return status as PaddleTransactionStatus;
  if (status === "canceled" || status === "cancelled") return "cancelled";
  return null;
}


export type PaddleAdjustmentAction = "credit" | "credit_reverse" | "refund" | "chargeback" | "chargeback_reverse" | "chargeback_warning" | "chargeback_warning_reverse";
export type PaddleAdjustmentStatus = "pending_approval" | "approved" | "rejected" | "reversed";

export function mapPaddleAdjustmentStatus(status: unknown): PaddleAdjustmentStatus | null {
  if (status === "pending_approval" || status === "approved" || status === "rejected" || status === "reversed") return status;
  return null;
}

export function isPaddleAdjustmentAction(action: unknown): action is PaddleAdjustmentAction {
  return action === "credit" || action === "credit_reverse" || action === "refund" || action === "chargeback" ||
    action === "chargeback_reverse" || action === "chargeback_warning" || action === "chargeback_warning_reverse";
}

export type PaddleSubscriptionStatus = "active" | "trialing" | "past_due" | "paused" | "cancelled" | "expired";

export function mapPaddleSubscriptionStatus(eventType: string, status: unknown): PaddleSubscriptionStatus | null {
  if (eventType === "subscription.canceled") return "cancelled";
  if (eventType === "subscription.expired") return "expired";
  if (eventType === "subscription.paused") return "paused";
  if (eventType === "subscription.resumed" || eventType === "subscription.activated") return "active";
  if (eventType === "subscription.past_due") return "past_due";
  if (eventType === "subscription.trialing") return "trialing";
  if (status === "active" || status === "trialing" || status === "past_due" || status === "paused") return status;
  if (status === "canceled" || status === "cancelled") return "cancelled";
  if (status === "expired") return "expired";
  return null;
}

export function subscriptionStatusKeepsPaidPlan(status: PaddleSubscriptionStatus): boolean {
  return status !== "cancelled" && status !== "expired" && status !== "paused";
}


export function getPaddleConfig() {
  const apiKey = process.env.PADDLE_API_KEY?.trim() || "";
  const clientToken = process.env.PADDLE_CLIENT_TOKEN?.trim() || "";
  const webhookSecret = process.env.PADDLE_WEBHOOK_SECRET?.trim() || "";
  const environment = (process.env.PADDLE_ENVIRONMENT?.trim() || "sandbox") as PaddleEnvironment;
  if (!["sandbox", "production"].includes(environment)) {
    throw new Error("PADDLE_ENVIRONMENT must be sandbox or production.");
  }
  const baseUrl = environment === "production" ? "https://api.paddle.com" : "https://sandbox-api.paddle.com";
  return { apiKey, clientToken, webhookSecret, environment, baseUrl };
}

export function getPaddlePriceId(
  planKey: PaddlePlanKey,
  billingInterval: PaddleBillingInterval = "month",
): string | null {
  const suffix = billingInterval === "year" ? "_ANNUAL" : "";
  const value = process.env["PADDLE_PRICE_" + planKey.toUpperCase() + suffix]?.trim() || "";
  return /^pri_[a-z0-9]{20,40}$/i.test(value) ? value : null;
}

export function getPaddlePlanForPrice(priceId: string): { planKey: PaddlePlanKey; billingInterval: PaddleBillingInterval } | null {
  for (const planKey of ["starter", "pro", "business"] as const) {
    for (const billingInterval of ["month", "year"] as const) {
      if (getPaddlePriceId(planKey, billingInterval) === priceId) return { planKey, billingInterval };
    }
  }
  return null;
}

export function isCardRequiredFreeTrialPrice(
  price: { interval?: string | null; frequency?: number | null; trial_period?: {
    interval?: string | null;
    frequency?: number | null;
    requires_payment_method?: boolean;
    has_unit_price?: boolean;
  } | null } | null,
  billingInterval: PaddleBillingInterval,
): boolean {
  return Boolean(
    price &&
    price.interval === billingInterval &&
    price.frequency === 1 &&
    price.trial_period?.interval === "day" &&
    price.trial_period.frequency === 7 &&
    price.trial_period.requires_payment_method !== false &&
    price.trial_period.has_unit_price !== true
  );
}

export async function paddleRequest<T = any>(path: string, init: RequestInit = {}): Promise<T> {
  const config = getPaddleConfig();
  if (!config.apiKey) throw new Error("PADDLE_API_KEY is not configured.");
  const response = await fetch(config.baseUrl + path, {
    ...init,
    cache: "no-store",
    signal: AbortSignal.timeout(15000),
    headers: {
      Authorization: "Bearer " + config.apiKey,
      "Paddle-Version": "1",
      "Content-Type": "application/json",
      ...(init.headers || {}),
    },
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error("Paddle API request failed (" + response.status + ").");
  }
  return data as T;
}

export async function createPaddleTransaction(
  priceId: string,
  customData: Record<string, string>,
): Promise<{ transactionId: string; status: string }> {
  const result = await paddleRequest<{ data?: { id?: string; status?: string } }>("/transactions", {
    method: "POST",
    body: JSON.stringify({
      items: [{ price_id: priceId, quantity: 1 }],
      collection_mode: "automatic",
      custom_data: customData,
    }),
  });
  const transactionId = result.data?.id;
  if (!transactionId || !/^txn_[a-z0-9]{20,40}$/i.test(transactionId)) {
    throw new Error("Paddle did not return a valid checkout transaction.");
  }
  return { transactionId, status: result.data?.status || "draft" };
}

export async function getPaddlePrice(priceId: string) {
  const result = await paddleRequest<{ data?: any }>("/prices/" + encodeURIComponent(priceId));
  const price = result.data;
  if (!price?.id || price.id !== priceId) throw new Error("Paddle price could not be verified.");
  const currencyCode = String(price.unit_price?.currency_code || "");
  if (!/^[A-Z]{3}$/.test(currencyCode)) throw new Error("Paddle price has an invalid currency.");
  const amountMinor = Number(price.unit_price?.amount);
  if (!Number.isSafeInteger(amountMinor) || amountMinor < 0) throw new Error("Paddle price has an invalid amount.");
  const fractionDigits = new Intl.NumberFormat("en", { style: "currency", currency: currencyCode }).resolvedOptions().maximumFractionDigits ?? 2;
  const trial = price.trial_period;
  return {
    id: price.id,
    amount: amountMinor / (10 ** fractionDigits),
    amount_minor: amountMinor,
    currency_code: currencyCode,
    interval: price.billing_cycle?.interval || null,
    frequency: price.billing_cycle?.frequency || null,
    trial_period: trial ? {
      interval: trial.interval || null,
      frequency: trial.frequency || null,
      requires_payment_method: trial.requires_payment_method !== false,
      has_unit_price: trial.unit_price !== null && trial.unit_price !== undefined,
    } : null,
    product_name: String(price.product?.name || price.name || ""),
  };
}

export function verifyPaddleWebhook(rawBody: string, signatureHeader: string, secret: string): boolean {
  if (!secret || !signatureHeader || !rawBody) return false;
  const parts = signatureHeader.split(";").map((part) => part.trim());
  const timestamp = parts.find((part) => part.startsWith("ts="))?.slice(3);
  const signatures = parts.filter((part) => part.startsWith("h1=")).map((part) => part.slice(3));
  if (!timestamp || !/^\d{10}$/.test(timestamp) || !signatures.length) return false;
  const timestampSeconds = Number(timestamp);
  if (!Number.isSafeInteger(timestampSeconds) || Math.abs(Date.now() / 1000 - timestampSeconds) > 300) return false;
  const expected = createHmac("sha256", secret).update(timestamp + ":" + rawBody, "utf8").digest("hex");
  const expectedBuffer = Buffer.from(expected, "hex");
  return signatures.some((signature) => {
    if (!/^[a-f0-9]{64}$/i.test(signature)) return false;
    const candidate = Buffer.from(signature, "hex");
    return candidate.length === expectedBuffer.length && timingSafeEqual(candidate, expectedBuffer);
  });
}
