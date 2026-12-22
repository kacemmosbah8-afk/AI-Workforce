import test from "node:test";
import assert from "node:assert/strict";

test("automatic dispatch only runs allowlisted tools with an injected server adapter", async () => {
  const { dispatchAgentTool } = await import("./agent-tool-adapters.ts");
  let executions = 0;
  const adapter = {
    key: "tasks.create",
    async execute(input, context) {
      executions += 1;
      assert.equal(context.workspaceId, "workspace-a");
      return { status: "succeeded", data: { title: input.title } };
    },
  };
  const result = await dispatchAgentTool("tasks.create", { title: "Call customer" }, {
    workspaceId: "workspace-a",
    agentId: "agent-a",
    enabledTools: ["tasks.create"],
    mode: "automatic",
  }, { "tasks.create": adapter });
  assert.equal(result.mode, "automatic");
  assert.equal(result.status, "executed");
  assert.equal(result.result.status, "succeeded");
  assert.equal(executions, 1);
});

test("CRM deal creation runs automatically only when explicitly enabled with a trusted adapter", async () => {
  const { dispatchAgentTool } = await import("./agent-tool-adapters.ts");
  let executions = 0;
  const result = await dispatchAgentTool("crm.deal.create", {
    contact_id: "123e4567-e89b-42d3-a456-426614174000",
    title: "Annual subscription",
    amount: 1250,
    currency: "USD",
    stage: "qualified",
  }, {
    workspaceId: "workspace-a",
    agentId: "agent-a",
    enabledTools: ["crm.deal.create"],
    mode: "automatic",
  }, {
    "crm.deal.create": {
      key: "crm.deal.create",
      async execute(input, context) {
        executions += 1;
        assert.equal(context.workspaceId, "workspace-a");
        assert.equal(input.title, "Annual subscription");
        return { status: "succeeded", data: { id: "deal-1" } };
      },
    },
  });
  assert.equal(result.mode, "automatic");
  assert.equal(result.status, "executed");
  assert.equal(executions, 1);
});

test("automatic dispatch keeps high-impact order creation approval-only", async () => {
  const { dispatchAgentTool } = await import("./agent-tool-adapters.ts");
  let executions = 0;
  const result = await dispatchAgentTool("orders.create", {
    contact_id: "123e4567-e89b-42d3-a456-426614174000",
    items: [{ product_id: "123e4567-e89b-42d3-a456-426614174001", quantity: 1 }],
  }, {
    workspaceId: "workspace-a",
    agentId: "agent-a",
    enabledTools: ["orders.create"],
    mode: "automatic",
  }, {
    "orders.create": {
      key: "orders.create",
      async execute() { executions += 1; return { status: "succeeded" }; },
    },
  });
  assert.deepEqual(result, { mode: "automatic", status: "blocked", reason: "approval_required" });
  assert.equal(executions, 0);
});

test("automatic dispatch cannot execute a tool that is not enabled", async () => {
  const { dispatchAgentTool } = await import("./agent-tool-adapters.ts");
  const result = await dispatchAgentTool("tasks.create", { title: "Call customer" }, {
    workspaceId: "workspace-a",
    agentId: "agent-a",
    enabledTools: [],
    mode: "automatic",
  }, {});
  assert.deepEqual(result, { mode: "automatic", status: "blocked", reason: "tool_not_enabled" });
});

test("AI employee can complete explicitly authorized internal tasks without an owner approval queue", async () => {
  const { makeReply } = await import("./agent-runtime.ts");
  const originalFetch = globalThis.fetch;
  const previousToken = process.env.NEON_AI_GATEWAY_TOKEN;
  const previousBase = process.env.NEON_AI_GATEWAY_BASE_URL;
  process.env.NEON_AI_GATEWAY_TOKEN = "test-token";
  process.env.NEON_AI_GATEWAY_BASE_URL = "https://gateway.test";
  const requests = [];
  globalThis.fetch = async (_url, init) => {
    const body = JSON.parse(init.body);
    requests.push(body);
    if (requests.length === 1) {
      return new Response(JSON.stringify({
        choices: [{ message: {
          content: "I will create that task.",
          tool_calls: [{ id: "call-task-1", type: "function", function: {
            name: "tasks_create", arguments: JSON.stringify({ title: "Call customer" }),
          } }],
        } }],
        usage: { total_tokens: 40 },
      }), { status: 200, headers: { "Content-Type": "application/json" } });
    }
    return new Response(JSON.stringify({
      choices: [{ message: { content: "تم إنشاء المهمة بنجاح." } }],
      usage: { total_tokens: 22 },
    }), { status: 200, headers: { "Content-Type": "application/json" } });
  };
  const statements = [];
  let inTransaction = false;
  const client = {
    async query(sql, values = []) {
      const statement = String(sql);
      if (statement === "BEGIN") inTransaction = true;
      if (statement === "COMMIT" || statement === "ROLLBACK") inTransaction = false;
      if (statement.startsWith("SAVEPOINT") && !inTransaction) throw new Error("SAVEPOINT requires an active transaction");
      if (statement.includes("pg_advisory_xact_lock") && !inTransaction) throw new Error("transaction advisory lock requires an active transaction");
      statements.push({ sql: statement, values });
      if (statement.includes("select p.limits")) return { rows: [{ limits: { ai_requests_per_month: 100, ai_tokens_per_month: 100000 } }] };
      if (statement.includes("select coalesce(sum(quantity)")) return { rows: [{ used: "0" }] };
      if (statement.includes("insert into public.usage_records")) return { rows: [] };
      if (statement.includes("from public.agents a")) return { rows: [{
        id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", name: "Ada", role: "operations",
        instructions: "You are a helpful employee with clear action rules.", language: "Arabic",
        tone: "professional", goal: "Support customers", settings: {}, version_number: 1,
        version_instructions: "You are a helpful employee.", model_name: "gpt-5-mini",
        temperature: 0.4, max_output_tokens: 500, knowledge_sources: 0,
      }] };
      if (statement.includes("from public.agent_knowledge_chunks c")) return { rows: [] };
      if (statement.includes("select tool_key,config from public.agent_tools")) return { rows: [{ tool_key: "tasks.create", config: { execution_mode: "automatic" } }] };
      if (statement.includes("select name,phone,email from public.contacts")) return { rows: [{ name: "Ada", phone: null, email: null }] };
      if (statement.includes("current_setting('app.user_id'")) return { rows: [{ user_id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc" }] };
      if (statement.includes("insert into public.business_tasks")) return { rows: [{ id: "task-1", title: "Call customer", status: "open" }] };
      return { rows: [] };
    },
  };
  try {
    await client.query("BEGIN");
    const reply = await makeReply(
      client,
      "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
      "أنشئ مهمة للاتصال بالعميل",
      "wamid.auto-task-1",
      "conversation-1",
      "contact-1",
    );
    await client.query("COMMIT");
    assert.equal(reply, "تم إنشاء المهمة بنجاح.");
    assert.equal(requests.length, 2, "the model should receive the real tool result before replying");
    assert.ok(requests[1].messages.some((message) => message.role === "tool" && message.tool_call_id === "call-task-1"));
    assert.ok(statements.some((item) => item.sql.includes("insert into public.business_tasks")));
    assert.equal(statements.some((item) => item.sql.includes("insert into public.agent_tool_approvals")), false);
    assert.ok(statements.some((item) => item.sql.includes("pg_advisory_xact_lock")));
  } finally {
    globalThis.fetch = originalFetch;
    if (previousToken === undefined) delete process.env.NEON_AI_GATEWAY_TOKEN; else process.env.NEON_AI_GATEWAY_TOKEN = previousToken;
    if (previousBase === undefined) delete process.env.NEON_AI_GATEWAY_BASE_URL; else process.env.NEON_AI_GATEWAY_BASE_URL = previousBase;
  }
});


test("failed adapters throw so the caller can roll back its surrounding transaction", async () => {
  const { dispatchAgentTool, hashAgentToolInput } = await import("./agent-tool-adapters.ts");
  const input = { title: "Call customer" };
  const adapter = {
    key: "tasks.create",
    async execute() { return { status: "failed", error: "simulated failure" }; },
  };
  await assert.rejects(
    () => dispatchAgentTool("tasks.create", input, {
      workspaceId: "workspace-a",
      agentId: "agent-a",
      enabledTools: ["tasks.create"],
      mode: "automatic",
    }, { "tasks.create": adapter }),
    /failed execution/,
  );
  await assert.rejects(
    () => dispatchAgentTool("tasks.create", input, {
      workspaceId: "workspace-a",
      agentId: "agent-a",
      enabledTools: ["tasks.create"],
      mode: "live",
      approval: {
        approved: true,
        approval_id: "approval-failed",
        approved_by: "owner-a",
        workspace_id: "workspace-a",
        agent_id: "agent-a",
        tool_key: "tasks.create",
        input_hash: hashAgentToolInput(input),
        expires_at: new Date(Date.now() + 60000).toISOString(),
      },
      consumeApproval: async () => true,
    }, { "tasks.create": adapter }),
    /failed execution/,
  );
});


test("automatic tool failures roll back to the savepoint and hide internal errors from the model", async () => {
  const { makeReply } = await import("./agent-runtime.ts");
  const originalFetch = globalThis.fetch;
  const previousToken = process.env.NEON_AI_GATEWAY_TOKEN;
  const previousBase = process.env.NEON_AI_GATEWAY_BASE_URL;
  process.env.NEON_AI_GATEWAY_TOKEN = "test-token";
  process.env.NEON_AI_GATEWAY_BASE_URL = "https://gateway.test";
  const requests = [];
  globalThis.fetch = async (_url, init) => {
    const body = JSON.parse(init.body);
    requests.push(body);
    if (requests.length === 1) {
      return new Response(JSON.stringify({
        choices: [{ message: {
          content: "I will create that task.",
          tool_calls: [{ id: "call-task-fail", type: "function", function: {
            name: "tasks_create", arguments: JSON.stringify({ title: "Call customer" }),
          } }],
        } }],
        usage: { total_tokens: 30 },
      }), { status: 200, headers: { "Content-Type": "application/json" } });
    }
    const toolMessage = body.messages.find((message) => message.role === "tool");
    const result = JSON.parse(toolMessage.content);
    assert.equal(result.status, "failed");
    assert.match(result.message, /rolled back/);
    assert.doesNotMatch(result.message, /sensitive internal SQL details/);
    return new Response(JSON.stringify({
      choices: [{ message: { content: "لم يكتمل إنشاء المهمة. سأحوّلك إلى أحد أعضاء الفريق." } }],
      usage: { total_tokens: 18 },
    }), { status: 200, headers: { "Content-Type": "application/json" } });
  };
  const statements = [];
  let inTransaction = false;
  const client = {
    async query(sql, values = []) {
      const statement = String(sql);
      if (statement === "BEGIN") inTransaction = true;
      if (statement === "COMMIT" || statement === "ROLLBACK") inTransaction = false;
      if (statement.startsWith("SAVEPOINT") && !inTransaction) throw new Error("SAVEPOINT requires an active transaction");
      statements.push({ sql: statement, values });
      if (statement.includes("select p.limits")) return { rows: [{ limits: { ai_requests_per_month: 100, ai_tokens_per_month: 100000 } }] };
      if (statement.includes("select coalesce(sum(quantity)")) return { rows: [{ used: "0" }] };
      if (statement.includes("insert into public.usage_records")) return { rows: [] };
      if (statement.includes("from public.agents a")) return { rows: [{
        id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", name: "Ada", role: "operations",
        instructions: "You are a helpful employee with clear action rules.", language: "Arabic",
        tone: "professional", goal: "Support customers", settings: {}, version_number: 1,
        version_instructions: "You are a helpful employee.", model_name: "gpt-5-mini",
        temperature: 0.4, max_output_tokens: 500, knowledge_sources: 0,
      }] };
      if (statement.includes("from public.agent_knowledge_chunks c")) return { rows: [] };
      if (statement.includes("select tool_key,config from public.agent_tools")) return { rows: [{ tool_key: "tasks.create", config: { execution_mode: "automatic" } }] };
      if (statement.includes("select name,phone,email from public.contacts")) return { rows: [{ name: "Ada", phone: null, email: null }] };
      if (statement.includes("current_setting('app.user_id'")) return { rows: [{ user_id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc" }] };
      if (statement.includes("insert into public.business_tasks")) throw new Error("sensitive internal SQL details must not reach the model");
      return { rows: [] };
    },
  };
  try {
    await client.query("BEGIN");
    const reply = await makeReply(
      client,
      "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
      "أنشئ مهمة للاتصال بالعميل",
      "wamid.auto-task-fail",
      "conversation-fail",
      "contact-fail",
    );
    await client.query("COMMIT");
    assert.match(reply, /لم يكتمل إنشاء المهمة/);
    assert.ok(statements.some((item) => item.sql === "rollback to savepoint aiw_auto_tool_action"));
    assert.ok(statements.some((item) => item.sql === "release savepoint aiw_auto_tool_action"));
  } finally {
    globalThis.fetch = originalFetch;
    if (previousToken === undefined) delete process.env.NEON_AI_GATEWAY_TOKEN; else process.env.NEON_AI_GATEWAY_TOKEN = previousToken;
    if (previousBase === undefined) delete process.env.NEON_AI_GATEWAY_BASE_URL; else process.env.NEON_AI_GATEWAY_BASE_URL = previousBase;
  }
});
