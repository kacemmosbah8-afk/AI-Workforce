import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";

const source = await readFile(new URL("../app/api/cron/dispatch/route.ts", import.meta.url), "utf8");

test("unified cron dispatcher authenticates before invoking workers", () => {
  assert.match(source, /const secret = process\.env\.CRON_SECRET/);
  assert.match(source, /!secret \|\| request\.headers\.get\("authorization"\) !== "Bearer " \+ secret/);
  assert.match(source, /return Response\.json\(\{ error: "Unauthorized" \}, \{ status: 401, headers \}\)/);
  assert.ok(source.indexOf("if (!secret") < source.indexOf("Promise.all(workers.map"));
});

test("unified dispatcher includes every durable messaging, automation and billing worker", () => {
  const workers = [
    ["whatsapp_outbox", "/api/cron/whatsapp-outbox"],
    ["workflow_events", "/api/cron/workflow-events"],
    ["scheduled_workflows", "/api/cron/workflows"],
    ["webchat_replies", "/api/cron/webchat-replies"],
    ["agent_orchestration", "/api/cron/agent-orchestration"],
    ["billing_notifications", "/api/cron/billing-notifications"],
    ["billing_notification_emails", "/api/cron/billing-notification-emails"],
  ];
  for (const [name, path] of workers) {
    assert.ok(source.includes('name: "' + name + '"'), "missing worker " + name);
    assert.ok(source.includes('path: "' + path + '"'), "missing route " + path);
  }
  assert.equal((source.match(/\{ name: "[a-z_]+", path:/g) || []).length, workers.length);
});

test("dispatcher invokes workers concurrently and returns aggregate failure status safely", () => {
  assert.match(source, /Promise\.all\(workers\.map/);
  assert.match(source, /status: failed === 0 \? 200 : 503/);
  assert.match(source, /Cache-Control.*no-store/);
  assert.match(source, /catch \{\s*return \{ worker: worker\.name, ok: false, status: 500, result: null \};/);
  assert.doesNotMatch(source, /error:\s*(?:String\(error\)|error\.message)/);
});
