import assert from "node:assert/strict";
import { test } from "node:test";
import { evaluateWorkflowCondition, executeWorkflowSteps, safeWorkflowError } from "./workflow-executor.ts";

test("workflow executor creates tenant-scoped business tasks", async () => {
  const calls = [];
  const client = {
    async query(sql, values) {
      calls.push({ sql: String(sql), values });
      return { rows: [{ id: "task-1", title: "Call customer", status: "open" }] };
    },
  };
  const output = await executeWorkflowSteps(client, "workspace-1", [
    { type: "create_task", title: "Call customer", priority: "high" },
  ]);
  assert.deepEqual(output, [{ type: "create_task", id: "task-1", title: "Call customer", status: "open" }]);
  assert.match(calls[0].sql, /insert into public\.business_tasks/);
  assert.equal(calls[0].values[0], "workspace-1");
});

test("workflow executor rejects unsupported actions without database writes", async () => {
  let calls = 0;
  const client = { async query() { calls += 1; return { rows: [] }; } };
  await assert.rejects(
    () => executeWorkflowSteps(client, "workspace-1", [{ type: "send_email", to: "someone@example.com" }]),
    /Unsupported workflow step/,
  );
  assert.equal(calls, 0);
});

test("workflow executor rejects appointment conflicts before insert", async () => {
  const calls = [];
  const client = {
    async query(sql, values) {
      calls.push(String(sql));
      if (String(sql).includes("select id from public.appointments")) return { rows: [{ id: "existing" }] };
      return { rows: [] };
    },
  };
  await assert.rejects(
    () => executeWorkflowSteps(client, "workspace-1", [{
      type: "create_appointment",
      customer_name: "Customer",
      service_name: "Consultation",
      starts_at: "2027-01-02T10:00:00.000Z",
      ends_at: "2027-01-02T11:00:00.000Z",
    }]),
    /conflicts with an existing booking/,
  );
  assert.equal(calls.length, 2);
  assert.match(calls[0], /pg_advisory_xact_lock/);
  assert.match(calls[1], /select id from public\.appointments/);
});

test("workflow executor creates tenant-scoped appointments after checking conflicts", async () => {
  const calls = [];
  const client = {
    async query(sql, values) {
      calls.push({ sql: String(sql), values });
      if (String(sql).includes("select id from public.appointments")) return { rows: [] };
      return { rows: [{ id: "appointment-1", customer_name: "Customer", service_name: "Consultation", status: "pending" }] };
    },
  };
  const output = await executeWorkflowSteps(client, "workspace-1", [{
    type: "create_appointment",
    customer_name: "Customer",
    customer_phone: "+213555000000",
    service_name: "Consultation",
    starts_at: "2027-01-02T10:00:00.000Z",
    ends_at: "2027-01-02T11:00:00.000Z",
    timezone: "Africa/Algiers",
  }]);
  assert.equal(output[0].type, "create_appointment");
  assert.equal(output[0].id, "appointment-1");
  assert.match(calls[0].sql, /pg_advisory_xact_lock/);
  assert.equal(calls[0].values[0], "workspace-1");
  assert.match(calls[1].sql, /select id from public\.appointments/);
  assert.match(calls[2].sql, /insert into public\.appointments/);
  assert.equal(calls[2].values[0], "workspace-1");
  assert.equal(calls[2].values[6], "Africa/Algiers");
});

test("workflow executor rejects invalid appointment timezones before database writes", async () => {
  let calls = 0;
  const client = { async query() { calls += 1; return { rows: [] }; } };
  await assert.rejects(
    () => executeWorkflowSteps(client, "workspace-1", [{
      type: "create_appointment",
      customer_name: "Customer",
      service_name: "Consultation",
      starts_at: "2027-01-02T10:00:00.000Z",
      ends_at: "2027-01-02T11:00:00.000Z",
      timezone: "Not/A_Timezone",
    }]),
    /Invalid appointment step/,
  );
  assert.equal(calls, 0);
});

test("workflow conditions evaluate nested event values with safe operators", () => {
  const context = { payload: { stock_quantity: 3, product_name: "Abaya", tags: ["priority","restock"] } };
  assert.equal(evaluateWorkflowCondition(context, { field: "payload.stock_quantity", operator: "less_or_equal", value: 5 }), true);
  assert.equal(evaluateWorkflowCondition(context, { field: "payload.product_name", operator: "contains", value: "bay" }), true);
  assert.equal(evaluateWorkflowCondition(context, { field: "payload.tags", operator: "contains", value: "restock" }), true);
  assert.equal(evaluateWorkflowCondition(context, { field: "payload.missing", operator: "exists" }), false);
  assert.throws(() => evaluateWorkflowCondition(context, { field: "payload.__proto__", operator: "exists" }), /condition field is invalid/i);
});

test("workflow condition branches run the matching tenant-scoped actions and render event templates", async () => {
  const calls = [];
  const client = {
    async query(sql, values) {
      calls.push({ sql: String(sql), values });
      return { rows: [{ id: "task-low-stock", title: values[1], status: "open" }] };
    },
  };
  const output = await executeWorkflowSteps(client, "workspace-1", [{
    type: "condition",
    field: "payload.stock_quantity",
    operator: "less_or_equal",
    value: 5,
    then_steps: [{ type: "create_task", title: "Restock {{payload.product_name}} — {{payload.stock_quantity}} units" }],
    else_steps: [{ type: "create_task", title: "Stock healthy" }],
  }], { trigger: "event", payload: { product_name: "Abaya", stock_quantity: 3 } });
  assert.equal(output[0].type, "condition");
  assert.equal(output[0].passed, true);
  assert.equal(output[0].output[0].title, "Restock Abaya — 3 units");
  assert.equal(calls.length,1);
  assert.match(calls[0].sql,/insert into public\.business_tasks/);
  assert.equal(calls[0].values[0],"workspace-1");
});

test("workflow condition branches skip actions when the condition is false", async () => {
  let calls = 0;
  const client = { async query(_sql, values) { calls += 1; return { rows: [{ id: "task-healthy", title: values[1], status: "open" }] }; } };
  const output = await executeWorkflowSteps(client, "workspace-1", [{
    type: "condition", field: "payload.stock_quantity", operator: "greater_than", value: 5,
    then_steps: [{ type: "create_task", title: "Unexpected" }],
    else_steps: [{ type: "create_task", title: "Restock required" }],
  }], { payload: { stock_quantity: 2 } });
  assert.equal(output[0].passed,false);
  assert.equal(output[0].output[0].title,"Restock required");
  assert.equal(calls,1);
});


test("workflow executor creates a CRM deal only for a contact in the same workspace", async () => {
  const calls = [];
  const client = {
    async query(sql, values) {
      calls.push({ sql: String(sql), values });
      if (String(sql).includes("from public.contacts")) return { rows: [{ id: values[1] }] };
      return { rows: [{
        id: "deal-1", title: values[2], contact_id: values[1], amount: values[3],
        currency: values[4], stage: values[5], probability: values[6],
      }] };
    },
  };
  const contactId = "123e4567-e89b-42d3-a456-426614174000";
  const output = await executeWorkflowSteps(client, "workspace-1", [{
    type: "create_deal", contact_id: contactId, title: "Expansion {{payload.customer}}",
    amount: 1250.5, currency: "USD", stage: "qualified", probability: 45,
  }], { payload: { customer: "Acme" } });
  assert.equal(output[0].id, "deal-1");
  assert.equal(output[0].title, "Expansion Acme");
  assert.match(calls[0].sql, /from public\.contacts/);
  assert.equal(calls[0].values[0], "workspace-1");
  assert.match(calls[1].sql, /insert into public\.crm_deals/);
  assert.equal(calls[1].values[0], "workspace-1");
  assert.equal(calls[1].values[1], contactId);
  assert.equal(calls[1].values[3], 1250.5);
});

test("workflow executor refuses cross-workspace CRM contacts and invalid deal stages before insert", async () => {
  let inserts = 0;
  const client = {
    async query(sql) {
      if (String(sql).includes("from public.contacts")) return { rows: [] };
      if (String(sql).includes("insert into public.crm_deals")) inserts += 1;
      return { rows: [] };
    },
  };
  const step = {
    type: "create_deal",
    contact_id: "123e4567-e89b-42d3-a456-426614174000",
    title: "Expansion",
    stage: "qualified",
  };
  await assert.rejects(() => executeWorkflowSteps(client, "workspace-1", [step]), /not found in this workspace/);
  await assert.rejects(() => executeWorkflowSteps(client, "workspace-1", [{ ...step, stage: "closed" }]), /Invalid CRM deal workflow step/);
  assert.equal(inserts, 0);
});


test("workflow diagnostics preserve approved user-safe errors and redact database internals", () => {
  assert.equal(safeWorkflowError(new Error("Appointment conflicts with an existing booking.")), "Appointment conflicts with an existing booking.");
  assert.equal(safeWorkflowError(new Error('duplicate key value violates unique constraint "crm_deals_pkey"')), "An action failed. Check the workflow configuration and try again.");
  assert.equal(safeWorkflowError(new Error("permission denied for table crm_deals")), "An action failed. Check the workflow configuration and try again.");
  assert.equal(safeWorkflowError(new Error("provider token=secret-value")), "An action failed. Check the workflow configuration and try again.");
});
