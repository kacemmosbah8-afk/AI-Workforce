import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";

test("unified cron dispatcher authenticates and fans out to every durable worker", async () => {
  const source = await readFile(new URL("../../app/api/cron/dispatch/route.ts", import.meta.url), "utf8");
  for (const worker of [
    "whatsapp_outbox",
    "workflow_events",
    "scheduled_workflows",
    "webchat_replies",
    "agent_orchestration",
  ]) assert.match(source, new RegExp(worker));
  assert.match(source, /authorization.*Bearer/);
  assert.match(source, /Promise\.all\(workers\.map/);
  assert.match(source, /status: failed === 0 \? 200 : 503/);
  assert.match(source, /Cache-Control.*no-store/);
});
