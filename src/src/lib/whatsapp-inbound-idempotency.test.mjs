import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { storeInbound } from "./whatsapp-inbound-store.ts";

test("duplicate WhatsApp provider message IDs persist only one inbound message", async () => {
  let inserted = false;
  const statements = [];
  const client = {
    async query(sql, values = []) {
      const statement = String(sql);
      statements.push({ statement, values });
      if (statement.includes("insert into contacts")) return { rows: [{ id: "contact-1" }] };
      if (statement.includes("select id,status from conversations")) {
        return { rows: [{ id: "conversation-1", status: "open" }] };
      }
      if (statement.includes("insert into messages")) {
        if (inserted) return { rows: [] };
        inserted = true;
        return { rows: [{ id: "message-1" }] };
      }
      throw new Error("Unexpected SQL in inbound idempotency test: " + statement);
    },
  };
  const account = { workspace_id: "workspace-1", agent_id: "agent-1", channel_account_id: "channel-1" };
  const value = { metadata: { phone_number_id: "phone-1" }, contacts: [{ profile: { name: "Customer" } }] };
  const message = { id: "wamid-unique-1", from: "+15550001", text: { body: "Hello" } };

  const first = await storeInbound(client, account, value, message);
  const duplicate = await storeInbound(client, account, value, message);

  assert.equal(first.duplicate, false);
  assert.equal(first.messageId, "message-1");
  assert.equal(duplicate.duplicate, true);
  assert.equal(duplicate.messageId, null);
  assert.equal(statements.filter(({ statement }) => statement.includes("insert into messages")).length, 2);
  assert.ok(statements.some(({ statement }) =>
    statement.includes("on conflict(workspace_id,external_message_id)") && statement.includes("do nothing"),
  ));
});

test("inbound orchestration enqueue is unique per workspace and inbound message", async () => {
  const source = await readFile(new URL("./whatsapp-inbound.ts", import.meta.url), "utf8");
  const migration = await readFile(new URL("../../migrations/20261225_agent_orchestration_jobs.sql", import.meta.url), "utf8");
  assert.ok(source.includes("on conflict(workspace_id,inbound_message_id) do nothing"));
  assert.ok(migration.includes("UNIQUE (workspace_id, inbound_message_id)"));
});
