import test from "node:test";
import assert from "node:assert/strict";
import { createSandboxSimulation, validateSandboxInput } from "./agent-tool-sandbox.ts";

const contact = "123e4567-e89b-42d3-a456-426614174000";
const product = "123e4567-e89b-42d3-a456-426614174001";
const conversation = "123e4567-e89b-42d3-a456-426614174002";

const validInputs = [
  ["crm.contact.update", { contact_id: contact, name: "Ada", email: "ada@example.com" }],
  ["crm.deal.create", { contact_id: contact, title: "Annual subscription", amount: 1250.5, currency: "USD", stage: "qualified", probability: 45, expected_close_date: "2027-02-15", source: "website" }],
  ["orders.create", { contact_id: contact, items: [{ product_id: product, quantity: 2 }] }],
  ["appointments.book", { customer_name: "Ada", contact_id: contact, service_name: "Consultation", starts_at: "2027-01-01T10:00:00+01:00", ends_at: "2027-01-01T11:00:00+01:00", timezone: "Africa/Algiers" }],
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
  assert.throws(() => validateSandboxInput("crm.deal.create", { contact_id: contact, title: "Deal", amount: -1 }), /non-negative/);
  assert.throws(() => validateSandboxInput("crm.deal.create", { contact_id: contact, title: "Deal", currency: "US" }), /three-letter/);
  assert.throws(() => validateSandboxInput("crm.deal.create", { contact_id: contact, title: "Deal", stage: "closed" }), /pipeline stage/);
  assert.throws(() => validateSandboxInput("crm.deal.create", { contact_id: contact, title: "Deal", expected_close_date: "2027-02-30" }), /real YYYY-MM-DD/);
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


test("live dispatch fails closed unless tool, exact-input approval and one-time consumer all exist", async () => {
  const { dispatchAgentTool, hashAgentToolInput } = await import("./agent-tool-adapters.ts");
  const input = { title: "Call customer" };
  const base = { workspaceId: "workspace-a", agentId: "agent-a", enabledTools: ["tasks.create"], mode: "live" };
  assert.deepEqual(await dispatchAgentTool("tasks.create", input, base), {
    mode: "live", status: "blocked", reason: "approval_required",
  });
  const approval = {
    approved: true, approval_id: "approval-1", approved_by: "owner-a",
    workspace_id: "workspace-a", agent_id: "agent-a", tool_key: "tasks.create",
    input_hash: hashAgentToolInput(input), expires_at: new Date(Date.now() + 60000).toISOString(),
  };
  const approved = { ...base, approval };
  assert.deepEqual(await dispatchAgentTool("tasks.create", input, approved), {
    mode: "live", status: "blocked", reason: "adapter_unavailable",
  });
  const mismatched = { ...approved, approval: { ...approval, workspace_id: "workspace-b" } };
  assert.deepEqual(await dispatchAgentTool("tasks.create", input, mismatched), {
    mode: "live", status: "blocked", reason: "approval_scope_mismatch",
  });
  assert.deepEqual(await dispatchAgentTool("tasks.create", { title: "Different action" }, {
    ...approved, consumeApproval: async () => true,
  }), { mode: "live", status: "blocked", reason: "approval_scope_mismatch" });
  assert.deepEqual(await dispatchAgentTool("tasks.create", input, { ...approved, enabledTools: [] }), {
    mode: "live", status: "blocked", reason: "tool_not_enabled",
  });
  const expired = { ...approved, approval: { ...approval, expires_at: "2020-01-01T00:00:00.000Z" }, consumeApproval: async () => true };
  assert.deepEqual(await dispatchAgentTool("tasks.create", input, expired), {
    mode: "live", status: "blocked", reason: "approval_scope_mismatch",
  });
});

test("live dispatch calls only the explicitly injected, matching server adapter", async () => {
  const { dispatchAgentTool } = await import("./agent-tool-adapters.ts");
  let calls = 0;
  let receivedContext;
  const adapter = {
    key: "tasks.create",
    async execute(input, context) {
      calls += 1;
      receivedContext = context;
      return { status: "succeeded", data: { title: input.title } };
    },
  };
  const { hashAgentToolInput } = await import("./agent-tool-adapters.ts");
  const input = { title: "Call customer" };
  const context = {
    workspaceId: "workspace-a",
    agentId: "agent-a",
    enabledTools: ["tasks.create"],
    mode: "live",
    approval: {
      approved: true, approval_id: "approval-2", approved_by: "owner-a",
      workspace_id: "workspace-a", agent_id: "agent-a", tool_key: "tasks.create",
      input_hash: hashAgentToolInput(input), expires_at: new Date(Date.now() + 60000).toISOString(),
    },
    consumeApproval: async (approvalId, inputHash) => approvalId === "approval-2" && inputHash === hashAgentToolInput(input),
  };
  const result = await dispatchAgentTool("tasks.create", input, context, { "tasks.create": adapter });
  assert.equal(calls, 1);
  assert.deepEqual(receivedContext, { workspaceId: "workspace-a", agentId: "agent-a" });
  assert.equal(result.status, "executed");
  assert.equal(result.result.status, "succeeded");
});

test("approval input hashing is stable across object key order", async () => {
  const { hashAgentToolInput } = await import("./agent-tool-adapters.ts");
  assert.equal(
    hashAgentToolInput({ title: "Task", metadata: { z: 1, a: 2 } }),
    hashAgentToolInput({ metadata: { a: 2, z: 1 }, title: "Task" }),
  );
  assert.notEqual(
    hashAgentToolInput({ title: "Task A" }),
    hashAgentToolInput({ title: "Task B" }),
  );
});


test("database adapters scope every operation to the workspace and calculate order totals from catalog prices", async () => {
  const { createDatabaseAgentToolAdapters } = await import("./agent-tool-db-adapters.ts");
  const workspaceId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  const agentId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
  const actorId = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
  const contactId = "123e4567-e89b-42d3-a456-426614174000";
  const productId = "123e4567-e89b-42d3-a456-426614174001";
  const conversationId = "123e4567-e89b-42d3-a456-426614174002";
  const calls = [];
  const client = {
    async query(sql, values = []) {
      calls.push({ sql: String(sql), values });
      if (String(sql).includes("from public.agents where workspace_id=$1 and id=$2")) return { rows: [{ id: agentId }] };
      if (String(sql).includes("update public.contacts")) return { rows: [{ id: contactId, name: "Ada", email: "ada@example.com", phone: null }] };
      if (String(sql).includes("select id,name,phone from public.contacts")) return { rows: [{ id: contactId, name: "Ada", phone: "+966500000000" }] };
      if (String(sql).includes("select id,phone,email from public.contacts")) return { rows: [{ id: contactId, phone: "+966500000000", email: "ada@example.com" }] };
      if (String(sql).includes("from public.products where workspace_id=$1 and id=any($2::uuid[])")) return { rows: [{ id: productId, name: "Widget", sku: "W-1", price_minor: "500", currency: "SAR", stock_quantity: 0, track_inventory: false }] };
      if (String(sql).includes("insert into public.orders")) return { rows: [{ id: "order-1", order_number: "AIW-TEST", status: "new", currency: "SAR", subtotal_minor: "1000", shipping_minor: "100", total_minor: "1100" }] };
      if (String(sql).includes("insert into public.appointments")) return { rows: [{ id: "appointment-1", status: "pending" }] };
      if (String(sql).includes("select 1 from public.workspace_members")) return { rows: [{ ok: 1 }] };
      if (String(sql).includes("insert into public.business_tasks")) return { rows: [{ id: "task-1", title: "Call customer" }] };
      if (String(sql).includes("select id,status from public.conversations")) return { rows: [{ id: conversationId, status: "open" }] };
      if (String(sql).includes("insert into public.handoffs")) return { rows: [{ id: "handoff-1", conversation_id: conversationId, status: "open" }] };
      if (String(sql).includes("select id from public.appointments") || String(sql).includes("select id from public.handoffs")) return { rows: [] };
      return { rows: [] };
    },
  };
  const adapters = createDatabaseAgentToolAdapters(client, workspaceId, agentId, actorId);
  const results = [];
  results.push(await adapters["crm.contact.update"].execute({ contact_id: contactId, name: "Ada", email: "ada@example.com" }));
  results.push(await adapters["orders.create"].execute({ contact_id: contactId, items: [{ product_id: productId, quantity: 2 }] }));
  results.push(await adapters["appointments.book"].execute({ customer_name: "Ada", contact_id: contactId, service_name: "Consultation", starts_at: "2027-01-01T10:00:00Z", ends_at: "2027-01-01T11:00:00Z", timezone: "Africa/Algiers" }));
  results.push(await adapters["tasks.create"].execute({ title: "Call customer", assignee_id: actorId }));
  results.push(await adapters["conversations.handoff"].execute({ conversation_id: conversationId, reason: "Customer requested a person" }));
  assert.equal(results.length, 5);
  assert.ok(results.every((result) => result.status === "succeeded"));
  const appointmentInsert = calls.find((call) => call.sql.includes("insert into public.appointments"));
  assert.equal(appointmentInsert.values[2], contactId);
  assert.equal(appointmentInsert.values[4], "+966500000000");
  assert.equal(appointmentInsert.values[5], "ada@example.com");
  const orderInsert = calls.find((call) => call.sql.includes("insert into public.orders"));
  assert.equal(orderInsert.values[4], 1000);
  assert.equal(orderInsert.values[5], 0);
  assert.equal(orderInsert.values[6], 1000);
  assert.ok(calls.every((call) => call.values[0] === workspaceId), "every SQL statement must carry the trusted workspace scope");
  assert.ok(calls.some((call) => call.sql.includes("pg_advisory_xact_lock")));
  assert.ok(calls.some((call) => call.sql.includes("update public.conversations")));
});

test("CRM deal adapter validates workspace contact and owner before inserting a pipeline opportunity", async () => {
  const { createDatabaseAgentToolAdapters } = await import("./agent-tool-db-adapters.ts");
  const workspaceId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  const agentId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
  const actorId = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
  const contactId = "123e4567-e89b-42d3-a456-426614174000";
  const ownerId = "123e4567-e89b-42d3-a456-426614174003";
  const statements = [];
  const client = {
    async query(sql, values = []) {
      const statement = String(sql);
      statements.push({ statement, values });
      if (statement.includes("from public.contacts")) return { rows: [{ id: contactId }] };
      if (statement.includes("from public.workspace_members")) return { rows: [{ ok: 1 }] };
      if (statement.includes("insert into public.crm_deals")) return { rows: [{ id: "deal-1", title: "Annual subscription", stage: "qualified" }] };
      return { rows: [] };
    },
  };
  const adapters = createDatabaseAgentToolAdapters(client, workspaceId, agentId, actorId);
  const result = await adapters["crm.deal.create"].execute({
    contact_id: contactId, title: "Annual subscription", amount: 1250.5, currency: "USD",
    stage: "qualified", probability: 45, owner_user_id: ownerId,
  });
  assert.equal(result.status, "succeeded");
  assert.equal(result.data.id, "deal-1");
  const insert = statements.find((item) => item.statement.includes("insert into public.crm_deals"));
  assert.ok(insert);
  assert.equal(insert.values[0], workspaceId);
  assert.equal(insert.values[1], contactId);
  assert.equal(insert.values[10], ownerId);
  assert.equal(insert.values[11], actorId);
});

test("database adapters reject missing or conflicting workspace records before writing", async () => {
  const { createDatabaseAgentToolAdapters } = await import("./agent-tool-db-adapters.ts");
  const workspaceId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  const agentId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
  const actorId = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
  const contactId = "123e4567-e89b-42d3-a456-426614174000";
  const productId = "123e4567-e89b-42d3-a456-426614174001";
  const missingContactClient = { async query(sql) { if (String(sql).includes("from public.agents where workspace_id=$1 and id=$2")) return { rows: [{ id: agentId }] }; return { rows: [] }; } };
  const missingContactAdapters = createDatabaseAgentToolAdapters(missingContactClient, workspaceId, agentId, actorId);
  await assert.rejects(
    missingContactAdapters["orders.create"].execute({ contact_id: contactId, items: [{ product_id: productId, quantity: 1 }], shipping_minor: 0 }),
    /Customer contact not found/,
  );
  const conflictClient = {
    async query(sql) {
      if (String(sql).includes("pg_advisory_xact_lock")) return { rows: [] };
      if (String(sql).includes("select id from public.appointments")) return { rows: [{ id: "existing-appointment" }] };
      return { rows: [] };
    },
  };
  const conflictAdapters = createDatabaseAgentToolAdapters(conflictClient, workspaceId, agentId, actorId);
  await assert.rejects(
    conflictAdapters["appointments.book"].execute({ customer_name: "Ada", service_name: "Consultation", starts_at: "2027-01-01T10:00:00Z", ends_at: "2027-01-01T11:00:00Z", timezone: "Africa/Algiers" }),
    /overlaps an existing appointment/,
  );
});


test("AI runtime only exposes enabled function tools and queues approval without executing", async () => {
  const { makeReply } = await import("./agent-runtime.ts");
  const originalFetch = globalThis.fetch;
  const previousGatewayToken = process.env.NEON_AI_GATEWAY_TOKEN;
  const previousGatewayBase = process.env.NEON_AI_GATEWAY_BASE_URL;
  process.env.NEON_AI_GATEWAY_TOKEN = "test-token";
  process.env.NEON_AI_GATEWAY_BASE_URL = "https://gateway.test";
  const requestBodies = [];
  const calls = [];
  globalThis.fetch = async (_url, init) => {
    requestBodies.push(JSON.parse(init.body));
    return new Response(JSON.stringify({
      choices: [{
        message: {
          content: "I can arrange that.",
          tool_calls: [{
            id: "call-task-1",
            function: { name: "tasks_create", arguments: JSON.stringify({ title: "Call customer" }) },
          }],
        },
      }],
      usage: { total_tokens: 42 },
    }), { status: 200, headers: { "Content-Type": "application/json" } });
  };
  const client = {
    async query(sql, values = []) {
      calls.push({ sql: String(sql), values });
      if (String(sql).includes("select p.limits")) return { rows: [{ limits: { ai_requests_per_month: 100, ai_tokens_per_month: 100000 } }] };
      if (String(sql).includes("select coalesce(sum(quantity)")) return { rows: [{ used: "0" }] };
      if (String(sql).includes("insert into public.usage_records")) return { rows: [] };
      if (String(sql).includes("from public.agents a")) return { rows: [{ id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", name: "Ada", role: "assistant", instructions: "You are a helpful employee with clear approval rules.", language: "English", tone: "helpful", goal: "Support customers", settings: {}, version_number: 1, version_instructions: "You are a helpful employee.", knowledge_sources: 0 }] };
      if (String(sql).includes("from public.agent_knowledge_chunks c")) return { rows: [] };
      if (String(sql).includes("select v.instructions")) return { rows: [{ instructions: "You are a helpful employee with clear approval rules.", personality: {}, model_name: "gpt-5-mini" }] };
      if (String(sql).includes("select content from agent_knowledge_chunks")) return { rows: [] };
      if (String(sql).includes("select name,price_minor,currency from products")) return { rows: [] };
      if (String(sql).includes("select tool_key,config from public.agent_tools")) return { rows: [{ tool_key: "tasks.create", config: {} }] };
      if (String(sql).includes("select name,phone,email from public.contacts")) return { rows: [{ name: "Ada", phone: "+966500000000", email: null }] };
      if (String(sql).includes("current_setting('app.user_id'")) return { rows: [{ user_id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc" }] };
      if (String(sql).includes("insert into public.agent_tool_approvals")) return { rows: [{ id: "approval-1", status: "pending" }] };
      return { rows: [] };
    },
  };
  try {
    const reply = await makeReply(client, "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", "Please create a task.", "wamid.test-message-1", "conversation-1", "contact-1");
    assert.match(reply, /owner\/admin approval/);
    assert.ok(reply.includes("awaiting workspace owner/admin approval and have not been executed"));
    assert.equal(requestBodies[0].tools.length, 1);
    assert.equal(requestBodies[0].tools[0].function.name, "tasks_create");
    assert.equal(requestBodies[0].parallel_tool_calls, false);
    assert.match(requestBodies[1].messages[0].content, /Current conversation ID: conversation-1/);
    assert.match(requestBodies[1].messages[0].content, /Current customer contact ID: contact-1/);
    assert.match(requestBodies[1].messages[0].content, /Ada/);
    const insert = calls.find((call) => call.sql.includes("insert into public.agent_tool_approvals"));
    assert.ok(insert);
    assert.equal(insert.values[2], "tasks.create");
    assert.deepEqual(JSON.parse(insert.values[4]), { title: "Call customer" });
    assert.match(insert.values[5], /^aiw_[a-f0-9]{64}$/);
    assert.equal(insert.values[6], "cccccccc-cccc-4ccc-8ccc-cccccccccccc");
    assert.equal(calls.some((call) => call.sql.includes("insert into public.business_tasks")), false);
  } finally {
    globalThis.fetch = originalFetch;
    if (previousGatewayToken === undefined) delete process.env.NEON_AI_GATEWAY_TOKEN; else process.env.NEON_AI_GATEWAY_TOKEN = previousGatewayToken;
    if (previousGatewayBase === undefined) delete process.env.NEON_AI_GATEWAY_BASE_URL; else process.env.NEON_AI_GATEWAY_BASE_URL = previousGatewayBase;
  }
});

test("AI runtime does not expose unconfigured tools", async () => {
  const { makeReply } = await import("./agent-runtime.ts");
  const originalFetch = globalThis.fetch;
  const previousGatewayToken = process.env.NEON_AI_GATEWAY_TOKEN;
  const previousGatewayBase = process.env.NEON_AI_GATEWAY_BASE_URL;
  process.env.NEON_AI_GATEWAY_TOKEN = "test-token";
  process.env.NEON_AI_GATEWAY_BASE_URL = "https://gateway.test";
  let requestBody;
  globalThis.fetch = async (_url, init) => {
    requestBody = JSON.parse(init.body);
    return new Response(JSON.stringify({ choices: [{ message: { content: "How can I help?" } }] }), {
      status: 200, headers: { "Content-Type": "application/json" },
    });
  };
  const client = {
    async query(sql) {
      if (String(sql).includes("select p.limits")) return { rows: [{ limits: { ai_requests_per_month: 100, ai_tokens_per_month: 100000 } }] };
      if (String(sql).includes("select coalesce(sum(quantity)")) return { rows: [{ used: "0" }] };
      if (String(sql).includes("insert into public.usage_records")) return { rows: [] };
      if (String(sql).includes("from public.agents a")) return { rows: [{ id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", name: "Ada", role: "assistant", instructions: "You are a helpful employee.", language: "English", tone: "helpful", goal: "Support customers", settings: {}, version_number: 1, version_instructions: "You are a helpful employee.", knowledge_sources: 0 }] };
      if (String(sql).includes("from public.agent_knowledge_chunks c")) return { rows: [] };
      if (String(sql).includes("select v.instructions")) return { rows: [{ instructions: "You are a helpful employee.", personality: {}, model_name: "gpt-5-mini" }] };
      if (String(sql).includes("select content from agent_knowledge_chunks")) return { rows: [] };
      if (String(sql).includes("select name,price_minor,currency from products")) return { rows: [] };
      if (String(sql).includes("select tool_key,config from public.agent_tools")) return { rows: [] };
      return { rows: [] };
    },
  };
  try {
    const reply = await makeReply(client, "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", "Hello");
    assert.equal(reply, "How can I help?");
    assert.equal(Object.hasOwn(requestBody, "tools"), false);
  } finally {
    globalThis.fetch = originalFetch;
    if (previousGatewayToken === undefined) delete process.env.NEON_AI_GATEWAY_TOKEN; else process.env.NEON_AI_GATEWAY_TOKEN = previousGatewayToken;
    if (previousGatewayBase === undefined) delete process.env.NEON_AI_GATEWAY_BASE_URL; else process.env.NEON_AI_GATEWAY_BASE_URL = previousGatewayBase;
  }
});


test("approval store verifies persisted payload hash and atomically consumes only the matching approval", async () => {
  const { getAgentToolApprovalContext } = await import("./agent-tool-approval-store.ts");
  const { hashAgentToolInput } = await import("./agent-tool-adapters.ts");
  const input = { title: "Prepare proposal" };
  const hash = hashAgentToolInput(input);
  const calls = [];
  const client = {
    async query(sql, values = []) {
      calls.push({ sql: String(sql), values });
      if (String(sql).includes("select id, workspace_id, agent_id, tool_key")) {
        return { rows: [{
          id: "approval-1", workspace_id: "workspace-1", agent_id: "agent-1",
          tool_key: "tasks.create", input_hash: hash, input_payload: input,
          approved_by: "owner-1", expires_at: new Date(Date.now() + 60000).toISOString(),
        }] };
      }
      if (String(sql).includes("consume_agent_tool_approval")) return { rows: [{ consumed: true }] };
      return { rows: [] };
    },
  };
  const context = await getAgentToolApprovalContext(client, "workspace-1", "agent-1", "approval-1", "tasks.create");
  assert.deepEqual(context.input, input);
  assert.equal(context.approval.approval_id, "approval-1");
  assert.equal(await context.consumeApproval("wrong-id", hash), false);
  assert.equal(await context.consumeApproval("approval-1", hash), true);
  assert.equal(calls.filter((call) => call.sql.includes("consume_agent_tool_approval")).length, 1);
});

test("approval store fails closed when the persisted action payload no longer matches its hash", async () => {
  const { getAgentToolApprovalContext } = await import("./agent-tool-approval-store.ts");
  const client = {
    async query() {
      return { rows: [{
        id: "approval-1", workspace_id: "workspace-1", agent_id: "agent-1",
        tool_key: "tasks.create", input_hash: "0".repeat(64),
        input_payload: { title: "Altered task" }, approved_by: "owner-1",
        expires_at: new Date(Date.now() + 60000).toISOString(),
      }] };
    },
  };
  const context = await getAgentToolApprovalContext(client, "workspace-1", "agent-1", "approval-1", "tasks.create");
  assert.equal(context.approval, null);
  assert.equal(context.input, null);
  assert.equal(await context.consumeApproval("approval-1", "0".repeat(64)), false);
});


test("company knowledge retrieval ranks English query terms and source titles", async () => {
  const { rankKnowledge } = await import("./agent-context.ts");
  const chunks = [
    { title: "Shipping policy", source_type: "text", chunk_index: 0, content: "Delivery takes two business days.", updated_at: new Date("2026-01-01") },
    { title: "Refund and returns", source_type: "faq", chunk_index: 0, content: "Customers can request a refund within fourteen days.", updated_at: new Date("2026-01-02") },
    { title: "Product catalogue", source_type: "product_catalog", chunk_index: 0, content: "Cotton fabric and available colours.", updated_at: new Date("2026-01-03") },
  ];
  const ranked = rankKnowledge(chunks, "What is the refund policy?");
  assert.equal(ranked[0].title, "Refund and returns");
});

test("company knowledge retrieval supports Arabic query terms", async () => {
  const { rankKnowledge } = await import("./agent-context.ts");
  const chunks = [
    { title: "Delivery policy", source_type: "text", chunk_index: 0, content: "التوصيل خلال يومين إلى جميع الولايات.", updated_at: new Date("2026-01-01") },
    { title: "سياسة الاسترجاع", source_type: "faq", chunk_index: 0, content: "يمكن للعميل طلب الاسترجاع خلال أربعة عشر يوماً من الاستلام.", updated_at: new Date("2026-01-02") },
  ];
  const ranked = rankKnowledge(chunks, "ما هي سياسة الاسترجاع؟");
  assert.equal(ranked[0].title, "سياسة الاسترجاع");
});

test("knowledge chunking preserves bounded, non-empty chunks", async () => {
  const { splitKnowledgeText } = await import("./knowledge-storage.ts");
  const chunks = splitKnowledgeText("A".repeat(4000));
  assert.equal(chunks.length, 3);
  assert.ok(chunks.every((chunk) => chunk.length > 0 && chunk.length <= 1800));
});


test("knowledge upload rejects files that claim to be PDF without a PDF signature", async () => {
  const { extractKnowledgeText } = await import("./knowledge-storage.ts");
  await assert.rejects(
    extractKnowledgeText("not-a-pdf.pdf", "application/pdf", Buffer.from("this is not a PDF")),
    /valid PDF signature/,
  );
});


test("company knowledge retrieval does not inject unrelated chunks when there is no match", async () => {
  const { rankKnowledge } = await import("./agent-context.ts");
  const chunks = [
    { title: "Delivery", source_type: "text", chunk_index: 0, content: "Delivery takes two days.", updated_at: new Date("2026-01-01") },
    { title: "Returns", source_type: "faq", chunk_index: 0, content: "Refunds are available within fourteen days.", updated_at: new Date("2026-01-02") },
  ];
  assert.deepEqual(rankKnowledge(chunks, "What is the clinic opening schedule?"), []);
});


test("AI runtime turns a missing employee into a non-retryable handoff condition", async () => {
  const { makeReply, AgentRuntimeError } = await import("./agent-runtime.ts");
  const client = { async query() { return { rows: [] }; } };
  await assert.rejects(
    () => makeReply(client, "workspace-1", "missing-agent", "Hello"),
    (error) => error instanceof AgentRuntimeError &&
      error.code === "AI_EMPLOYEE_NOT_FOUND" &&
      error.retryable === false,
  );
});


test("CRM deal creation is exposed as a strict, owner-configurable function schema", async () => {
  const { getAgentFunctionTools, AGENT_TOOL_FUNCTION_KEYS } = await import("./agent-tool-schemas.ts");
  assert.equal(AGENT_TOOL_FUNCTION_KEYS.crm_deal_create, "crm.deal.create");
  const tools = getAgentFunctionTools(["crm.deal.create"]);
  assert.equal(tools.length, 1);
  assert.equal(tools[0].function.name, "crm_deal_create");
  assert.equal(tools[0].function.parameters.additionalProperties, false);
  assert.equal(tools[0].function.parameters.properties.expected_close_date.pattern, "^\\\\d{4}-\\\\d{2}-\\\\d{2}$");
});
