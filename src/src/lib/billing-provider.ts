import {
  createPaddleTransaction,
  getPaddleConfig,
  getPaddlePrice,
  getPaddlePriceId,
  isCardRequiredFreeTrialPrice,
  verifyPaddleWebhook,
} from "@/lib/paddle";

/**
 * Internal provider boundary for checkout creation and webhook authentication.
 * Paddle is the only enabled adapter today. Provider-specific event normalization
 * and ledger reconciliation remain in the Paddle webhook handler; a future
 * provider must implement those semantics before it can be enabled.
 */
export type BillingProviderName = "paddle";
export type BillingPlanKey = "starter" | "pro" | "business";
export type BillingInterval = "month" | "year";

export type BillingCheckoutRequest = {
  planKey: BillingPlanKey;
  billingInterval: BillingInterval;
  workspaceId: string;
  ownerUserId: string;
};

export type BillingCheckoutResult = {
  provider: BillingProviderName;
  transactionId: string;
  status: string;
  clientToken: string;
  environment: "sandbox" | "production";
};

export interface BillingProviderAdapter {
  readonly name: BillingProviderName;
  createCheckout(request: BillingCheckoutRequest): Promise<BillingCheckoutResult>;
  verifyWebhook(rawBody: string, signature: string): boolean;
  isCheckoutConfigured(request: Pick<BillingCheckoutRequest, "planKey" | "billingInterval">): boolean;
  isWebhookConfigured(): boolean;
}

function createPaddleAdapter(): BillingProviderAdapter {
  return {
    name: "paddle",
    isCheckoutConfigured(request) {
      const config = getPaddleConfig();
      const priceId = getPaddlePriceId(request.planKey, request.billingInterval);
      return Boolean(config.apiKey && config.clientToken && priceId);
    },
    isWebhookConfigured() {
      return Boolean(getPaddleConfig().webhookSecret);
    },
    async createCheckout(request) {
      const config = getPaddleConfig();
      if (!config.apiKey || !config.clientToken) {
        throw new Error("Paddle checkout is not configured.");
      }
      const priceId = getPaddlePriceId(request.planKey, request.billingInterval);
      if (!priceId) throw new Error("Paddle price is not configured.");
      const price = await getPaddlePrice(priceId);
      if (!isCardRequiredFreeTrialPrice(price, request.billingInterval)) {
        throw new Error("Paddle price does not satisfy the seven-day card-required trial policy.");
      }
      const transaction = await createPaddleTransaction(priceId, {
        workspace_id: request.workspaceId,
        owner_user_id: request.ownerUserId,
        plan_key: request.planKey,
        billing_interval: request.billingInterval,
      });
      return {
        provider: "paddle",
        transactionId: transaction.transactionId,
        status: transaction.status,
        clientToken: config.clientToken,
        environment: config.environment,
      };
    },
    verifyWebhook(rawBody, signature) {
      const config = getPaddleConfig();
      return Boolean(config.webhookSecret && verifyPaddleWebhook(rawBody, signature, config.webhookSecret));
    },
  };
}

/** Fail closed for unknown providers; Stripe is deliberately not enabled yet. */
export function getBillingProvider(): BillingProviderAdapter {
  const configured = (process.env.BILLING_PROVIDER || "paddle").trim().toLowerCase();
  if (configured !== "paddle") {
    throw new Error("The configured billing provider is not enabled.");
  }
  return createPaddleAdapter();
}
