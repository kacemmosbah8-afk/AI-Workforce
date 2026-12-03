import { classifyAgentIntent, routeToSpecialist, type RoutableAgent } from "./agent-router.ts";

export type DelegationStep = {
  intent: string;
  agentId: string;
  sequence: number;
};

export type DelegationPlan = {
  version: 1;
  status: "ready" | "fallback";
  maxSteps: number;
  steps: DelegationStep[];
  fallbackAgentId: string;
};

const INTENT_ORDER = ["sales", "support", "appointments", "billing", "operations"] as const;
const ROUTING_SIGNAL: Record<(typeof INTENT_ORDER)[number], string> = {
  sales: "buy",
  support: "help",
  appointments: "booking",
  billing: "invoice",
  operations: "delivery",
};
const INTENT_TERMS: Record<(typeof INTENT_ORDER)[number], string[]> = {
  sales: ["buy", "purchase", "price", "pricing", "product", "order", "catalog", "shop", "sell", "شراء", "اشتري", "سعر", "أسعار", "ثمن", "منتج", "طلب", "اطلب", "كتالوج", "بيع"],
  support: ["help", "support", "problem", "issue", "broken", "return", "refund", "complaint", "cancel", "مساعدة", "دعم", "مشكلة", "عطل", "إرجاع", "استرجاع", "شكوى", "الغاء", "إلغاء"],
  appointments: ["appointment", "booking", "book", "schedule", "availability", "meeting", "reservation", "موعد", "حجز", "احجز", "جدول", "توقيت", "متاح", "مقابلة"],
  billing: ["invoice", "payment", "billing", "subscription", "charge", "receipt", "pay", "فاتورة", "دفع", "اشتراك", "فوترة", "تسديد", "وصل"],
  operations: ["delivery", "shipping", "shipment", "tracking", "warehouse", "stock", "inventory", "توصيل", "شحن", "طرود", "تتبع", "مخزون", "مستودع"],
};

function normalize(value: string) {
  return value.toLocaleLowerCase().normalize("NFKC")
    .replace(/[\u064B-\u065F\u0670]/g, "")
    .replace(/[أإآ]/g, "ا").replace(/ى/g, "ي");
}

function containsTerm(message: string, term: string) {
  const normalizedTerm = normalize(term);
  if (normalizedTerm.includes(" ")) return message.includes(normalizedTerm);
  const words = message.match(/[\\p{L}\\p{N}]+/gu) || [];
  // Match Arabic definite-article forms (السعر/الفاتورة) to dictionary terms
  // without allowing broad substring matches.
  return words.some((word) => word === normalizedTerm ||
    (word.startsWith("ال") && word.length > 3 && word.slice(2) === normalizedTerm));
}

/**
 * Produces a bounded, deterministic delegation plan. This is planning only:
 * callers must execute steps through the normal agent runtime and its tool
 * approval policies; this module never performs business actions.
 */
export function planAgentDelegations(
  message: string,
  agents: RoutableAgent[],
  fallbackAgentId: string,
  maxSteps = 3,
): DelegationPlan {
  const safeLimit = Number.isInteger(maxSteps) ? Math.max(1, Math.min(3, maxSteps)) : 3;
  const normalized = normalize(message);
  const intents = INTENT_ORDER.filter((intent) =>
    INTENT_TERMS[intent].some((term) => containsTerm(normalized, term)),
  );

  if (!intents.length) {
    const intent = classifyAgentIntent(message);
    if (!intent) return { version: 1, status: "fallback", maxSteps: safeLimit, steps: [], fallbackAgentId };
    intents.push(intent as (typeof INTENT_ORDER)[number]);
  }

  const steps: DelegationStep[] = [];
  const usedAgents = new Set<string>();
  for (const intent of intents) {
    if (steps.length >= safeLimit) break;
    // Route by the already-classified intent, not the original compound text:
    // the router intentionally gives support signals priority, which would
    // otherwise swallow valid sales/billing delegations from the same request.
    const agentId = routeToSpecialist(ROUTING_SIGNAL[intent], agents, fallbackAgentId);
    if (agentId === fallbackAgentId || usedAgents.has(agentId)) continue;
    usedAgents.add(agentId);
    steps.push({ intent, agentId, sequence: steps.length + 1 });
  }

  return {
    version: 1,
    status: steps.length ? "ready" : "fallback",
    maxSteps: safeLimit,
    steps,
    fallbackAgentId,
  };
}
