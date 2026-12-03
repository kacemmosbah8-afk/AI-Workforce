import assert from "node:assert/strict";
import { test } from "node:test";
import { makeOrchestratedReply } from "./agent-orchestration-runtime.ts";

const workspaceId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const agents = [
  { id: "supervisor", name: "General Assistant", role: "assistant", goal: "Handle general customer conversations" },
  { id: "sales", name: "Sales Specialist", role: "sales", goal: "Product questions and orders" },
  { id: "support", name: "Support Specialist", role: "support", goal: "Returns and complaints" },
];

function makeClient() {
  const statements = [];
  const profiles = {
    supervisor: { name: "General Assistant", role: "assistant", goal: "Handle general customer conversations" },
    sales: { name: "Sales Specialist", role: "sales", goal: "Product questions and orders" },
    support: { name: "Support Specialist", role: "support", goal: "Returns and complaints" },
  };
  return {
    statements,
    async query(sql, values = []) {
      const statement = String(sql);
      statements.push({ sql: statement, values });
      if (statement.includes("select id,name,role,goal") && statement.includes("from public.agents")) {
        return { rows: agents };
      }
      if (statement.includes("insert into public.agent_orchestration_runs")) return { rows: [{ id: "trace-123" }] };
      if (statement.includes("select a.id,a.name,a.role")) {
        const profile = profiles[values[1]];
        return { rows: profile ? [{
          id: values[1], ...profile, instructions: "Use verified company facts only.",
          language: "match the customer", tone: "professional", settings: {},
          version_number: 1, version_instructions: "", model_name: "gpt-5-mini",
          temperature: 0.2, max_output_tokens: 500, knowledge_sources: 0,
        }] : [] };
      }
      if (statement.includes("from public.agent_knowledge_chunks")) return { rows: [] };
      if (statement.includes("select p.limits")) {
        return { rows: [{ limits: { ai_requests_per_month: 100, ai_tokens_per_month: 100000 } }] };
      }
      if (statement.includes("from public.usage_records")) return { rows: [{ used: "0" }] };
      if (statement.includes("insert into public.usage_records")) return { rows: [] };
      if (statement.includes("select tool_key,config from public.agent_tools")) return { rows: [] };
      if (statement.includes("select name,phone,email from public.contacts")) return { rows: [] };
      if (statement.includes("from public.messages m")) return { rows: [] };
      return { rows: [] };
    },
  };
}

function jsonResponse(payload, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

test("compound requests use read-only specialists, share bounded context and synthesize one supervisor reply", async () => {
  const client = makeClient();
  const originalFetch = globalThis.fetch;
  const previousToken = process.env.NEON_AI_GATEWAY_TOKEN;
  const previousBase = process.env.NEON_AI_GATEWAY_BASE_URL;
  process.env.NEON_AI_GATEWAY_TOKEN = "test-token";
  process.env.NEON_AI_GATEWAY_BASE_URL = "https://gateway.test";
  const requests = [];
  globalThis.fetch = async (_url, init) => {
    const body = JSON.parse(init.body);
    requests.push(body);
    const system = body.messages[0].content;
    if (system.includes("read-only specialist consultant")) {
      assert.equal(body.tools, undefined, "specialists must not receive executable tools");
      if (system.includes("sales aspect")) {
        return jsonResponse({
          choices: [{ message: { content: "Verified sales findings." } }],
          usage: { total_tokens: 30 },
        });
      }
      assert.match(system, /Verified sales findings/);
      return jsonResponse({
        choices: [{ message: { content: "Verified support findings." } }],
        usage: { total_tokens: 28 },
      });
    }
    assert.match(system, /Verified sales findings/);
    assert.match(system, /Verified support findings/);
    return jsonResponse({
      choices: [{ message: { content: "Supervisor final answer." } }],
      usage: { total_tokens: 35 },
    });
  };

  try {
    const reply = await makeOrchestratedReply(
      client,
      workspaceId,
      "supervisor",
      "I want to buy a product and also need help with a refund",
      "message-123",
      "conversation-123",
      "contact-123",
    );
    assert.equal(reply, "Supervisor final answer.");
    assert.equal(requests.length, 3, "two specialist analyses and one supervisor synthesis are expected");
    assert.ok(client.statements.some((item) => item.sql.includes("insert into public.agent_orchestration_runs")));
    assert.ok(client.statements.some((item) => item.sql.includes("set status=$3,completed_at=now()")));
    assert.ok(client.statements.some((item) =>
      item.sql.includes("where workspace_id=$1 and status='active'") &&
      item.values[0] === workspaceId,
    ));
    assert.equal(client.statements.some((item) =>
      /insert into public\.(orders|business_tasks|appointments|agent_tool_approvals)/i.test(item.sql),
    ), false, "read-only specialists and this supervisor response must not create business actions");
  } finally {
    globalThis.fetch = originalFetch;
    if (previousToken === undefined) delete process.env.NEON_AI_GATEWAY_TOKEN;
    else process.env.NEON_AI_GATEWAY_TOKEN = previousToken;
    if (previousBase === undefined) delete process.env.NEON_AI_GATEWAY_BASE_URL;
    else process.env.NEON_AI_GATEWAY_BASE_URL = previousBase;
  }
});


test("a single specialist remains read-only and the supervisor writes the customer-facing reply", async () => {
  const client = makeClient();
  const originalFetch = globalThis.fetch;
  const previousToken = process.env.NEON_AI_GATEWAY_TOKEN;
  const previousBase = process.env.NEON_AI_GATEWAY_BASE_URL;
  process.env.NEON_AI_GATEWAY_TOKEN = "test-token";
  process.env.NEON_AI_GATEWAY_BASE_URL = "https://gateway.test";
  const requests = [];
  globalThis.fetch = async (_url, init) => {
    const body = JSON.parse(init.body);
    requests.push(body);
    const system = body.messages[0].content;
    if (system.includes("read-only specialist consultant")) {
      assert.match(system, /support aspect/);
      assert.equal(body.tools, undefined);
      return jsonResponse({ choices: [{ message: { content: "Read-only support findings." } }] });
    }
    assert.match(system, /Read-only support findings/);
    return jsonResponse({ choices: [{ message: { content: "Supervisor-owned reply." } }] });
  };
  const persistedPlan = {
    version: 1,
    status: "ready",
    maxSteps: 3,
    steps: [{ intent: "support", agentId: "support", sequence: 1 }],
    fallbackAgentId: "supervisor",
  };
  try {
    const reply = await makeOrchestratedReply(
      client, workspaceId, "supervisor",
      "I need help with a refund",
      "message-single-specialist", "conversation-single-specialist", "contact-single-specialist",
      persistedPlan,
    );
    assert.equal(reply, "Supervisor-owned reply.");
    assert.equal(requests.length, 2);
    assert.ok(client.statements.some((item) => item.sql.includes("insert into public.agent_orchestration_runs")));
  } finally {
    globalThis.fetch = originalFetch;
    if (previousToken === undefined) delete process.env.NEON_AI_GATEWAY_TOKEN;
    else process.env.NEON_AI_GATEWAY_TOKEN = previousToken;
    if (previousBase === undefined) delete process.env.NEON_AI_GATEWAY_BASE_URL;
    else process.env.NEON_AI_GATEWAY_BASE_URL = previousBase;
  }
});

test("durable retries honor the validated delegation plan persisted at enqueue time", async () => {
  const client = makeClient();
  const originalFetch = globalThis.fetch;
  const previousToken = process.env.NEON_AI_GATEWAY_TOKEN;
  const previousBase = process.env.NEON_AI_GATEWAY_BASE_URL;
  process.env.NEON_AI_GATEWAY_TOKEN = "test-token";
  process.env.NEON_AI_GATEWAY_BASE_URL = "https://gateway.test";
  const requests = [];
  globalThis.fetch = async (_url, init) => {
    const body = JSON.parse(init.body);
    requests.push(body);
    const system = body.messages[0].content;
    if (system.includes("read-only specialist consultant")) {
      if (system.includes("support aspect")) {
        assert.equal(requests.filter((item) => item.messages[0].content.includes("read-only specialist consultant")).length, 1);
        return jsonResponse({ choices: [{ message: { content: "Stored support findings." } }], usage: { total_tokens: 20 } });
      }
      assert.match(system, /sales aspect/);
      return jsonResponse({ choices: [{ message: { content: "Stored sales findings." } }], usage: { total_tokens: 21 } });
    }
    assert.match(system, /Stored support findings/);
    assert.match(system, /Stored sales findings/);
    return jsonResponse({ choices: [{ message: { content: "Persisted-plan supervisor reply." } }], usage: { total_tokens: 25 } });
  };
  const persistedPlan = {
    version: 1,
    status: "ready",
    maxSteps: 3,
    steps: [
      { intent: "support", agentId: "support", sequence: 1 },
      { intent: "sales", agentId: "sales", sequence: 2 },
    ],
    fallbackAgentId: "supervisor",
  };
  try {
    const reply = await makeOrchestratedReply(
      client, workspaceId, "supervisor",
      "I want to buy a product and also need help with a refund",
      "message-persisted", "conversation-persisted", "contact-persisted",
      persistedPlan,
    );
    assert.equal(reply, "Persisted-plan supervisor reply.");
    assert.equal(requests.length, 3, "the persisted support-then-sales order and supervisor synthesis should run");
    assert.match(requests[0].messages[0].content, /support aspect/);
    assert.match(requests[1].messages[0].content, /sales aspect/);
    assert.equal(client.statements.some((item) => item.sql.includes("insert into public.agent_orchestration_runs")), true);
  } finally {
    globalThis.fetch = originalFetch;
    if (previousToken === undefined) delete process.env.NEON_AI_GATEWAY_TOKEN;
    else process.env.NEON_AI_GATEWAY_TOKEN = previousToken;
    if (previousBase === undefined) delete process.env.NEON_AI_GATEWAY_BASE_URL;
    else process.env.NEON_AI_GATEWAY_BASE_URL = previousBase;
  }
});

test("a failed specialist is recorded as partial and the supervisor safely continues", async () => {
  const client = makeClient();
  const originalFetch = globalThis.fetch;
  const previousToken = process.env.NEON_AI_GATEWAY_TOKEN;
  const previousBase = process.env.NEON_AI_GATEWAY_BASE_URL;
  process.env.NEON_AI_GATEWAY_TOKEN = "test-token";
  process.env.NEON_AI_GATEWAY_BASE_URL = "https://gateway.test";
  let specialistCalls = 0;
  globalThis.fetch = async (_url, init) => {
    const body = JSON.parse(init.body);
    const system = body.messages[0].content;
    if (system.includes("read-only specialist consultant")) {
      specialistCalls += 1;
      if (system.includes("sales aspect")) return jsonResponse({ error: "temporary failure" }, 503);
      assert.match(system, /Analysis unavailable/);
      return jsonResponse({
        choices: [{ message: { content: "Verified support findings." } }],
        usage: { total_tokens: 24 },
      });
    }
    assert.match(system, /Analysis unavailable/);
    assert.match(system, /Verified support findings/);
    return jsonResponse({
      choices: [{ message: { content: "Safe supervisor fallback." } }],
      usage: { total_tokens: 31 },
    });
  };

  try {
    const reply = await makeOrchestratedReply(
      client,
      workspaceId,
      "supervisor",
      "I want to buy a product and also need help with a refund",
      "message-456",
      "conversation-456",
      "contact-456",
    );
    assert.equal(reply, "Safe supervisor fallback.");
    assert.equal(specialistCalls, 2, "the failed specialist must not trigger an unbounded retry");
    const resultsWrite = client.statements.find((item) => item.sql.includes("set results=$3::jsonb"));
    assert.ok(resultsWrite);
    const results = JSON.parse(resultsWrite.values[2]);
    assert.equal(results[0].status, "failed");
    assert.equal(results[0].error_code, "SPECIALIST_UNAVAILABLE");
    assert.ok(client.statements.some((item) =>
      item.sql.includes("set status=$3,completed_at=now()") && item.values[2] === "partial",
    ));
  } finally {
    globalThis.fetch = originalFetch;
    if (previousToken === undefined) delete process.env.NEON_AI_GATEWAY_TOKEN;
    else process.env.NEON_AI_GATEWAY_TOKEN = previousToken;
    if (previousBase === undefined) delete process.env.NEON_AI_GATEWAY_BASE_URL;
    else process.env.NEON_AI_GATEWAY_BASE_URL = previousBase;
  }
});
