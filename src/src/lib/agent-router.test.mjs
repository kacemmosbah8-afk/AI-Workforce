import assert from "node:assert/strict";
import { test } from "node:test";
import { classifyAgentIntent, resolveWorkspaceAgent, routeToSpecialist } from "../lib/agent-router.ts";

const agents = [
  { id: "support-1", name: "Customer Care", role: "Customer Support", goal: "Resolve customer issues" },
  { id: "sales-1", name: "Sales Desk", role: "Sales", goal: "Help customers choose products" },
  { id: "booking-1", name: "Booking Assistant", role: "Appointments", goal: "Manage calendar bookings" },
];

test("classifies clear English and Arabic business intents", () => {
  assert.equal(classifyAgentIntent("What is the price of this product?"), "sales");
  assert.equal(classifyAgentIntent("أريد حجز موعد غدا"), "appointments");
  assert.equal(classifyAgentIntent("I need a refund for my order"), "support");
  assert.equal(classifyAgentIntent("أريد شراء هذا المنتج"), "sales");
  assert.equal(classifyAgentIntent("لدي مشكلة في التوصيل"), "support");
  assert.equal(classifyAgentIntent("مرحبا"), null);
  assert.equal(classifyAgentIntent("The border looks nice"), null);
});

test("routes only to a clearly matching active specialist profile", () => {
  assert.equal(routeToSpecialist("Can I buy this product?", agents, "support-1"), "sales-1");
  assert.equal(routeToSpecialist("Please book an appointment", agents, "support-1"), "booking-1");
});

test("keeps the assigned agent for ambiguous or unsupported intent", () => {
  assert.equal(routeToSpecialist("Hello there", agents, "support-1"), "support-1");
  assert.equal(routeToSpecialist("I have a question", agents, "support-1"), "support-1");
});

test("does not route on a weak goal-only match or an ambiguous specialist tie", () => {
  const weak = [{ id: "weak", name: "General Assistant", role: "Assistant", goal: "Sometimes discuss sales" }];
  assert.equal(routeToSpecialist("What is the price?", weak, "fallback"), "fallback");
  const tied = [agents[1], { ...agents[1], id: "sales-2" }];
  assert.equal(routeToSpecialist("I want to buy this", tied, "support-1"), "support-1");
});


test("loads specialist candidates only from the active workspace", async () => {
  let receivedSql = "";
  let receivedValues = [];
  const client = {
    async query(sql, values) {
      receivedSql = sql;
      receivedValues = values;
      return { rows: agents };
    },
  };
  const selected = await resolveWorkspaceAgent(client, "workspace-a", "support-1", "Can I buy this product?");
  assert.equal(selected, "sales-1");
  assert.match(receivedSql, /workspace_id=\$1/);
  assert.match(receivedSql, /status='active'/);
  assert.match(receivedSql, /deleted_at is null/);
  assert.deepEqual(receivedValues, ["workspace-a"]);
});
