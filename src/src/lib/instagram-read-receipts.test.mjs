import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";

const route = await readFile(new URL("../app/api/webhooks/whatsapp/route.ts", import.meta.url), "utf8");

test("Instagram messaging_seen events resolve the exact outbound provider message", () => {
  assert.match(route, /event\?\.read\?\.mid/);
  assert.match(route, /markInstagramMessageRead\(/);
  assert.match(route, /m\.external_message_id=\$3/);
  assert.match(route, /m\.direction='outbound'/);
});

test("Instagram read receipts are scoped to the connected business account and customer", () => {
  assert.match(route, /ca\.channel='instagram' AND ca\.external_account_id=\$1/);
  assert.match(route, /ct\.channel='instagram' AND ct\.external_contact_id=\$2/);
});

test("read receipts are stronger evidence and repair stale queued or failed local states", () => {
  assert.match(route, /SET status='read'/);
  assert.match(route, /m\.status IN \('queued','sent','delivered','read','failed'\)/);
  assert.match(route, /'delivery_state','read'/);
  assert.match(route, /SET status='sent',provider_message_id=coalesce/);
});

test("Instagram inbound message ingestion remains separate from read receipt handling", () => {
  assert.match(route, /ingestInstagramMessage\(String\(entry\?\.id \|\| ""\), event\)/);
});
