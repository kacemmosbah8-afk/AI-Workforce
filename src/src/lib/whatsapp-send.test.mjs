import assert from "node:assert/strict";
import { test } from "node:test";
import { seal } from "./crypto.ts";
import { sendText } from "./whatsapp-send.ts";

async function withSendContext(fetchResponse, run, planLimit = 100, channel = "whatsapp", failProviderUsage = false) {
  const previousKey = process.env.APP_ENCRYPTION_KEY;
  const previousResendKey = process.env.RESEND_API_KEY;
  const originalFetch = globalThis.fetch;
  process.env.APP_ENCRYPTION_KEY = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
  process.env.RESEND_API_KEY = "re_test_key";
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
      if (failProviderUsage && statement.includes("insert into public.provider_usage_events")) {
        throw new Error("simulated provider usage persistence failure");
      }
      if (statement.includes("select co.agent_id")) return { rows: [{
        agent_id: "agent-1",
        channel,
        display_name: "Support",
        external_account_id: channel === "email" ? "support@example.com" : channel === "instagram" ? "ig-business-id" : "phone-number-id",
        phone: "+15550100",
        email: "customer@example.net",
        external_contact_id: "ig-user-123",
        encrypted_access_token: token.encrypted_access_token,
        iv: token.iv,
        auth_tag: token.auth_tag,
      }] };
      if (statement.includes("select p.limits")) return { rows: [{ limits: { whatsapp_messages_per_month: planLimit, outbound_messages_per_month: planLimit } }] };
      if (statement.includes("select coalesce(sum(quantity)")) return { rows: [{ used: "0" }] };
      return { rows: [] };
    },
  };
  try { await run(client, requests, statements); }
  finally {
    globalThis.fetch = originalFetch;
    if (previousKey === undefined) delete process.env.APP_ENCRYPTION_KEY;
    else process.env.APP_ENCRYPTION_KEY = previousKey;
    if (previousResendKey === undefined) delete process.env.RESEND_API_KEY;
    else process.env.RESEND_API_KEY = previousResendKey;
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
    assert.ok(statements.some((sql) => sql.includes("insert into public.provider_usage_events")));
    assert.equal(statements.at(-1), "COMMIT");
  });
});

test("a Meta 200 response with a message ID is recorded as a confirmed send", async () => {
  await withSendContext({ messaging_product: "whatsapp", messages: [{ id: "wamid.confirmed-1" }] }, async (client, requests, statements) => {
    await client.query("BEGIN");
    const result = await sendText(client, "workspace-1", "conversation-1", "Hello", "40000000-0000-4000-8000-000000000001");
    await client.query("COMMIT");
    assert.equal(result.ok, true);
    assert.equal(result.id, "wamid.confirmed-1");
    assert.equal(requests.length, 1);
    const payload = JSON.parse(requests[0].init.body);
    assert.equal(payload.biz_opaque_callback_data, "40000000-0000-4000-8000-000000000001");
    assert.equal(statements[0], "BEGIN");
    assert.equal(statements.at(-1), "COMMIT");
  });
});


test("provider acceptance ID survives a later local usage persistence failure", async () => {
  await withSendContext(
    { messaging_product: "whatsapp", messages: [{ id: "wamid.accepted-before-db-error" }] },
    async (client, requests) => {
      await client.query("BEGIN");
      await assert.rejects(
        () => sendText(client, "workspace-1", "conversation-1", "Hello", "40000000-0000-4000-8000-000000000099"),
        (error) => error.name === "ProviderAcceptedPersistenceError" &&
          error.providerMessageId === "wamid.accepted-before-db-error",
      );
      assert.equal(requests.length, 1, "the provider was called exactly once");
    },
    100,
    "whatsapp",
    true,
  );
});

test("shared outbound plan limits prevent WhatsApp sends before quota is exceeded", async () => {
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


test("Instagram replies use the connected Instagram account and scoped customer ID", async () => {
  await withSendContext({ recipient_id: "ig-user-123", message_id: "ig-message-1" }, async (client, requests) => {
    await client.query("BEGIN");
    const result = await sendText(client, "workspace-1", "conversation-1", "Hello from Instagram");
    await client.query("COMMIT");
    assert.equal(result?.ok, true);
    assert.equal(result?.id, "ig-message-1");
    assert.match(requests[0].url, /^https:\/\/graph\\.instagram\\.com\/v27\\.0\/ig-business-id\/messages$/);
    const payload = JSON.parse(requests[0].init.body);
    assert.deepEqual(payload.recipient, { id: "ig-user-123" });
    assert.deepEqual(payload.message, { text: "Hello from Instagram" });
  }, 100, "instagram");
});

test("email replies use the platform Resend key and verified sender address", async () => {
  await withSendContext({ id: "email-message-1" }, async (client, requests) => {
    await client.query("BEGIN");
    const result = await sendText(client, "workspace-1", "conversation-1", "Hello by email", "40000000-0000-4000-8000-000000000123");
    await client.query("COMMIT");
    assert.equal(result?.ok, true);
    assert.equal(result?.id, "email-message-1");
    assert.equal(requests[0].url, "https://api.resend.com/emails");
    assert.match(requests[0].init.headers.Authorization, /^Bearer re_test_key$/);
    const payload = JSON.parse(requests[0].init.body);
    assert.equal(payload.from, "support@example.com");
    assert.deepEqual(payload.to, ["customer@example.net"]);
    assert.equal(payload.text, "Hello by email");
    assert.deepEqual(payload.tags, [{ name: "aiw_message_id", value: "40000000-0000-4000-8000-000000000123" }]);
  }, 100, "email");
});


test("the shared outbound allowance also blocks Instagram and email before provider sends", async () => {
  for (const channel of ["instagram", "email"]) {
    await withSendContext(
      channel === "instagram" ? { recipient_id: "ig-user-123", message_id: "unused" } : { id: "unused" },
      async (client, requests) => {
        await client.query("BEGIN");
        const result = await sendText(client, "workspace-1", "conversation-1", "Quota test");
        await client.query("COMMIT");
        assert.equal(result?.ok, false);
        assert.equal(result?.plan_limit_reached, true);
        assert.equal(requests.length, 0, channel + " provider must not be called after shared quota is reached");
      },
      0,
      channel,
    );
  }
});
