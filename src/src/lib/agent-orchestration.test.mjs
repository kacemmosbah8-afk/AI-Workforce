import assert from "node:assert/strict";
import { test } from "node:test";
import { planAgentDelegations } from "./agent-orchestration.ts";

const agents = [
  { id: "supervisor", name: "General Assistant", role: "assistant", goal: "Handle general customer conversations" },
  { id: "sales", name: "Sales Specialist", role: "sales", goal: "Product questions and orders" },
  { id: "support", name: "Support Specialist", role: "support", goal: "Returns and complaints" },
  { id: "billing", name: "Billing Specialist", role: "billing", goal: "Invoices and payments" },
];

test("plans bounded multi-specialist delegation for compound English requests", () => {
  const plan = planAgentDelegations("I want to buy this product and also request a refund for my last order", agents, "supervisor");
  assert.equal(plan.status, "ready");
  assert.deepEqual(plan.steps.map((step) => step.intent), ["sales", "support"]);
  assert.deepEqual(plan.steps.map((step) => step.agentId), ["sales", "support"]);
  assert.deepEqual(plan.steps.map((step) => step.sequence), [1, 2]);
});

test("plans bilingual multi-specialist delegation", () => {
  const plan = planAgentDelegations("أريد معرفة السعر وأيضا لدي مشكلة في الفاتورة", agents, "supervisor");
  assert.deepEqual(plan.steps.map((step) => step.intent), ["sales", "support", "billing"].filter((intent) => plan.steps.some((step) => step.intent === intent)));
  assert.ok(plan.steps.some((step) => step.agentId === "sales"));
  assert.ok(plan.steps.some((step) => step.agentId === "billing"));
});

test("caps delegation, deduplicates specialists and never selects the fallback as a delegate", () => {
  const plan = planAgentDelegations("buy product, check invoice, and refund order", agents, "supervisor", 2);
  assert.ok(plan.steps.length <= 2);
  assert.equal(new Set(plan.steps.map((step) => step.agentId)).size, plan.steps.length);
  assert.ok(plan.steps.every((step) => step.agentId !== "supervisor"));
});

test("ambiguous requests safely produce a supervisor fallback plan", () => {
  const plan = planAgentDelegations("hello there", agents, "supervisor");
  assert.equal(plan.status, "fallback");
  assert.deepEqual(plan.steps, []);
  assert.equal(plan.fallbackAgentId, "supervisor");
});

test("unmatched specialist intents are not fabricated into delegations", () => {
  const plan = planAgentDelegations("I need an appointment tomorrow", agents, "supervisor");
  assert.equal(plan.status, "fallback");
  assert.deepEqual(plan.steps, []);
});
