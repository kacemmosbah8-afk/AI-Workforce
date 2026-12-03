import assert from "node:assert/strict";
import { test } from "node:test";
import { seal } from "./crypto.ts";
import { sendText } from "./whatsapp-send.ts";

async function withSendContext(fetchResponse, run, planLimit = 100) {
  const previousKey = process.env.APP_ENCRYPTION_KEY;
  const originalFetch = globalThis.fetch;
  process.env.APP_ENCRYPTION_KEY = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
  const token = seal("test-business-token");
  const requests = [];
  globalThis.fetch = async (url, init) => {
    requests.push({ url: String(url), init });
    return new Response(JSON.stringify(fetchResponse), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  };
  const statements = [];
  const client = {
    async query(sql) {
      const statement = String(sql);
      statements.push(statement);
      if (statement.includes("select co.agent_id")) return { rows: [{
        agent_id: "agent-1",
        external_account_id: "phone-number-id",
        phone: "+15550100",
        encrypted_access_token: token.encrypted_access_token,
        iv: token.iv,
        auth_tag: token.auth_tag,
      }] };
      if (statement.includes("select p.limits")) return { rows: [{ limits: { whatsapp_messages_per_month: planLimit } }] };
      if (statement.includes("select coalesce(sum(quantity)")) return { rows: [{ used: "0" }] };
      return { rows: [] };
    },
  };
  try { await run(client, requests, statements); }
  finally {
    globalThis.fetch = originalFetch;
    if (previousKey === undefined) delete process.env.APP_ENCRYPTION_KEY;
    else process.env.APP_ENCRYPTION_KEY = previousKey;
  }
}

test("a Meta 200 response without a message ID is ambiguous, never marked sent or retried", async () => {
  await withSendContext({ messaging_product: "whatsapp" }, async (client, requests, statements) => {
    await client.query("BEGIN");
    const result = await sendText(client, "workspace-1", "conversation-1", "Hello");
    await client.query("COMMIT");
    assert.equal(result.ok, false);
    assert.equal(result.ambiguous, true);
    assert.equal(result.retryable, false);
    assert.equal(result.id, null);
    assert.equal(requests.length, 1);
    assert.equal(statements[0], "BEGIN");
    assert.ok(statements.some((sql) => sql.includes("pg_advisory_xact_lock")));
    assert.ok(statements.some((sql) => sql.includes("insert into public.usage_records")));
    assert.equal(statements.at(-1), "COMMIT");
  });
});

test("a Meta 200 response with a message ID is recorded as a confirmed send", async () => {
  await withSendContext({ messaging_product: "whatsapp", messages: [{ id: "wamid.confirmed-1" }] }, async (client, requests, statements) => {
    await client.query("BEGIN");
    const result = await sendText(client, "workspace-1", "conversation-1", "Hello");
    await client.query("COMMIT");
    assert.equal(result.ok, true);
    assert.equal(result.id, "wamid.confirmed-1");
    assert.equal(requests.length, 1);
    assert.equal(statements[0], "BEGIN");
    assert.equal(statements.at(-1), "COMMIT");
  });
});


test("WhatsApp plan limits prevent provider sends before quota is exceeded", async () => {
  await withSendContext({ messaging_product: "whatsapp", messages: [{ id: "unused" }] }, async (client, requests, statements) => {
    await client.query("BEGIN");
    const result = await sendText(client, "workspace-1", "conversation-1", "Hello");
    await client.query("COMMIT");
    assert.equal(result?.ok, false);
    assert.equal(result?.plan_limit_reached, true);
    assert.equal(requests.length, 0, "Meta must not be called after the workspace quota is reached");
    assert.equal(statements.at(-1), "COMMIT");
  }, 0);
});
