import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const usage = readFileSync(new URL("./usage.ts", import.meta.url), "utf8");

test("paused subscriptions have a distinct safe read-only error", () => {
  assert.match(usage, /WORKSPACE_SUBSCRIPTION_PAUSED/);
  assert.match(usage, /status === "paused"/);
  assert.match(usage, /Resume billing to continue making changes/);
});

test("all quota, feature, storage, channel, and usage writes check paused status", () => {
  for (const fn of [
    "assertPlanLimit",
    "assertActiveAgentLimit",
    "assertPlanFeature",
    "recordUsage",
    "assertWorkflowCountLimit",
    "assertKnowledgeStorageLimit",
    "assertChannelLimit",
  ]) {
    const start = usage.indexOf("export async function " + fn + "(");
    assert.notEqual(start, -1, fn + " exists");
    const next = usage.indexOf("\nexport async function ", start + 1);
    const block = usage.slice(start, next === -1 ? undefined : next);
    assert.match(block, /assertWorkspaceNotPaused\(client, workspaceId\)/, fn + " enforces pause");
  }
});
