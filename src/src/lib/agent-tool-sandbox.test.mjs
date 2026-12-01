import test from "node:test";
import assert from "node:assert/strict";
import { createSandboxSimulation, validateSandboxInput } from "./agent-tool-sandbox.ts";

const contact = "123e4567-e89b-42d3-a456-426614174000";
const product = "123e4567-e89b-42d3-a456-426614174001";
const conversation = "123e4567-e89b-42d3-a456-426614174002";

const validInputs = [
  ["crm.contact.update", { contact_id: contact, name: "Ada", email: "ada@example.com" }],
  ["orders.create", { contact_id: contact, items: [{ product_id: product, quantity: 2 }], shipping_minor: 0 }],
  ["appointments.book", { customer_name: "Ada", service_name: "Consultation", starts_at: "2027-01-01T10:00:00+01:00", ends_at: "2027-01-01T11:00:00+01:00", timezone: "Africa/Algiers" }],
  ["tasks.create", { title: "Call customer", due_at: "2027-01-01T10:00:00Z" }],
  ["conversations.handoff", { conversation_id: conversation, reason: "Customer requested a person" }],
];

test("validates all five supported tool contracts", () => {
  for (const [key, input] of validInputs) {
    const result = validateSandboxInput(key, input);
    assert.equal(result.key, key);
    const expected = { ...input };
    if (key === "appointments.book") {
      expected.starts_at = new Date(input.starts_at).toISOString();
      expected.ends_at = new Date(input.ends_at).toISOString();
    }
    if (key === "tasks.create" && input.due_at) expected.due_at = new Date(input.due_at).toISOString();
    assert.deepEqual(result.input, expected);
  }
});

test("rejects unsupported tool keys, fields and malformed input", () => {
  assert.throws(() => validateSandboxInput("payments.refund", {}), /not supported/);
  assert.throws(() => validateSandboxInput("tasks.create", { title: "Call", admin: true }), /Unsupported field/);
  assert.throws(() => validateSandboxInput("crm.contact.update", { contact_id: "not-a-uuid", name: "Ada" }), /valid UUID/);
  assert.throws(() => validateSandboxInput("orders.create", { contact_id: contact, items: [{ product_id: product, quantity: 0 }] }), /quantity/);
  assert.throws(() => validateSandboxInput("orders.create", { contact_id: contact, items: [{ product_id: product, quantity: 1 }, { product_id: product, quantity: 2 }] }), /only once/);
  assert.throws(() => validateSandboxInput("appointments.book", { customer_name: "Ada", service_name: "Consultation", starts_at: "2027-01-01T10:00:00", ends_at: "2027-01-01T11:00:00Z", timezone: "Africa/Algiers" }), /explicit timezone/);
  assert.throws(() => validateSandboxInput("appointments.book", { customer_name: "Ada", service_name: "Consultation", starts_at: "2027-01-01T11:00:00Z", ends_at: "2027-01-01T10:00:00Z", timezone: "Africa/Algiers" }), /later than/);
  assert.throws(() => validateSandboxInput("appointments.book", { customer_name: "Ada", service_name: "Consultation", starts_at: "2027-01-01T10:00:00Z", ends_at: "2027-01-01T11:00:00Z", timezone: "Mars/Olympus" }), /IANA timezone/);
});

test("simulation never reports or performs side effects", () => {
  for (const [key, input] of validInputs) {
    const validated = validateSandboxInput(key, input);
    for (const scenario of ["success", "not_found", "permission_denied", "provider_unavailable", "conflict"]) {
      const result = createSandboxSimulation(validated.key, validated.input, scenario);
      assert.equal(result.simulation, true);
      assert.equal(result.mode, "dry_run");
      assert.equal(result.effects.database_writes, 0);
      assert.equal(result.effects.external_requests, 0);
      assert.equal(result.effects.messages_sent, 0);
      assert.equal(result.effects.records_created, 0);
      assert.equal(result.effects.records_updated, 0);
      assert.ok(result.trace.length > 0);
      if (scenario === "success") assert.equal(result.status, "simulated_success_live_action_blocked");
      else assert.equal(result.status, "simulated_failure");
    }
  }
});
