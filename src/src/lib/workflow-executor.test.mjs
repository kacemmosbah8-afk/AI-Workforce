import assert from "node:assert/strict";
import { test } from "node:test";
import { executeWorkflowSteps } from "./workflow-executor.ts";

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
