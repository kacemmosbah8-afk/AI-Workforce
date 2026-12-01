import assert from "node:assert/strict";
import { test } from "node:test";
import { buildConversationHistory } from "../lib/agent-conversation-history.ts";

test("conversation history maps contact and human/agent messages to chat roles", () => {
  const result = buildConversationHistory([
    { id: "1", direction: "inbound", sender_type: "contact", content: "I need a booking" },
    { id: "2", direction: "outbound", sender_type: "agent", content: "Which day?" },
    { id: "3", direction: "inbound", sender_type: "contact", content: "Tomorrow" },
    { id: "4", direction: "outbound", sender_type: "human", content: "A teammate confirmed 10 AM" },
  ], "3", "Tomorrow");
  assert.deepEqual(result, [
    { role: "user", content: "I need a booking" },
    { role: "assistant", content: "Which day?" },
    { role: "user", content: "Tomorrow" },
    { role: "assistant", content: "A teammate confirmed 10 AM" },
  ]);
});

test("current inbound is not duplicated and absent current message is appended", () => {
  const rows = [{ id: "m1", direction: "inbound" as const, sender_type: "contact", content: "Hello" }];
  assert.equal(buildConversationHistory(rows, "m1", "Hello").length, 1);
  assert.deepEqual(buildConversationHistory([], undefined, "Hello"), [{ role: "user", content: "Hello" }]);
});

test("history is bounded, chronological and content is capped", () => {
  const rows = Array.from({ length: 30 }, (_, i) => ({
    id: String(i), direction: i % 2 ? "outbound" as const : "inbound" as const,
    sender_type: i % 2 ? "agent" : "contact", content: "x".repeat(5000),
  }));
  const result = buildConversationHistory(rows, undefined, "last", 8);
  assert.equal(result.length, 8);
  assert.ok(result.every((item) => item.content.length <= 4000));
  assert.equal(result[7].role, "user");
  assert.equal(result[7].content, "last");
});
