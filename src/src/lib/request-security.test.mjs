import assert from "node:assert/strict";
import { test } from "node:test";
import { isJsonRequest, isSameOriginRequest, readJsonObject } from "./request-security.ts";

test("same-origin protection rejects cross-origin and malformed origins", () => {
  const same = new Request("https://app.example/api/tasks", {
    method: "POST",
    headers: { origin: "https://app.example", "content-type": "application/json" },
    body: "{}",
  });
  const cross = new Request("https://app.example/api/tasks", {
    method: "POST",
    headers: { origin: "https://attacker.example", "content-type": "application/json" },
    body: "{}",
  });
  const malformed = new Request("https://app.example/api/tasks", {
    method: "POST",
    headers: { origin: "not a url", "content-type": "application/json" },
    body: "{}",
  });
  assert.equal(isSameOriginRequest(same), true);
  assert.equal(isSameOriginRequest(cross), false);
  assert.equal(isSameOriginRequest(malformed), false);
});

test("JSON content type is checked exactly", () => {
  assert.equal(isJsonRequest(new Request("https://app.example", { method: "POST", headers: { "content-type": "application/json; charset=utf-8" }, body: "{}" })), true);
  assert.equal(isJsonRequest(new Request("https://app.example", { method: "POST", headers: { "content-type": "text/plain" }, body: "{}" })), false);
});

test("JSON object reader enforces streamed byte limits", async () => {
  const valid = new Request("https://app.example", { method: "POST", body: '{"safe":true}' });
  assert.deepEqual(await readJsonObject(valid, 32), { safe: true });
  const oversized = new Request("https://app.example", { method: "POST", body: '{"payload":"this is too long"}' });
  assert.equal(await readJsonObject(oversized, 8), null);
  const array = new Request("https://app.example", { method: "POST", body: '["not","an","object"]' });
  assert.equal(await readJsonObject(array, 64), null);
});
