import assert from "node:assert/strict";
import { test } from "node:test";
import { fetchWebsiteKnowledge } from "./knowledge-storage.ts";

test("website knowledge import rejects insecure schemes and local hostnames", async () => {
  await assert.rejects(() => fetchWebsiteKnowledge("http://example.com"), /public HTTPS/);
  await assert.rejects(() => fetchWebsiteKnowledge("https://localhost"), /public HTTPS/);
  await assert.rejects(() => fetchWebsiteKnowledge("https://127.0.0.1"), /non-public network/);
  await assert.rejects(() => fetchWebsiteKnowledge("https://192.168.1.10"), /non-public network/);
});

test("website knowledge import rejects embedded credentials and nonstandard ports", async () => {
  await assert.rejects(() => fetchWebsiteKnowledge("https://user:pass@example.com"), /public HTTPS/);
  await assert.rejects(() => fetchWebsiteKnowledge("https://example.com:8443"), /public HTTPS/);
});
