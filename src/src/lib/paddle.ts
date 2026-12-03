import { createHmac, timingSafeEqual } from "node:crypto";

export type PaddlePlanKey = "starter" | "pro" | "business";
export type PaddleEnvironment = "sandbox" | "production";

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

export function getPaddlePriceId(planKey: PaddlePlanKey): string | null {
  const names: Record<PaddlePlanKey, string> = {
    starter: "PADDLE_PRICE_STARTER",
    pro: "PADDLE_PRICE_PRO",
    business: "PADDLE_PRICE_BUSINESS",
  };
  const value = process.env[names[planKey]]?.trim() || "";
  return /^pri_[a-z0-9]{20,40}$/i.test(value) ? value : null;
}

export function getPaddlePlanForPrice(priceId: string): PaddlePlanKey | null {
  for (const planKey of ["starter", "pro", "business"] as const) {
    if (getPaddlePriceId(planKey) === priceId) return planKey;
  }
  return null;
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
  return {
    id: price.id,
    amount: String(price.unit_price?.amount || "0"),
    currency_code: String(price.unit_price?.currency_code || "USD"),
    interval: price.billing_cycle?.interval || null,
    frequency: price.billing_cycle?.frequency || null,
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
  if (!Number.isSafeInteger(timestampSeconds) || Math.abs(Date.now() / 1000 - timestampSeconds) > 5) return false;
  const expected = createHmac("sha256", secret).update(timestamp + ":" + rawBody, "utf8").digest("hex");
  const expectedBuffer = Buffer.from(expected, "hex");
  return signatures.some((signature) => {
    if (!/^[a-f0-9]{64}$/i.test(signature)) return false;
    const candidate = Buffer.from(signature, "hex");
    return candidate.length === expectedBuffer.length && timingSafeEqual(candidate, expectedBuffer);
  });
}
