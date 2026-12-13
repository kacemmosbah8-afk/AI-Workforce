import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const source = (path) => readFile(new URL(path, import.meta.url), "utf8");

test("workflow event wake-up is authenticated, deferred, and bounded", async () => {
  const helper = await source("./workflow-event-wake.ts");
  assert.match(helper, /import \{ after \} from "next\/server"/);
  assert.match(helper, /after\(async \(\) =>/);
  assert.match(helper, /Authorization: "Bearer " \+ secret/);
  assert.match(helper, /cache: "no-store"/);
  assert.match(helper, /AbortSignal\.timeout\(50_000\)/);
  assert.match(helper, /api\/cron\/workflow-events/);
  assert.match(helper, /VERCEL_URL/);
});

test("business mutations wake the event worker after tenant transactions return", async () => {
  const routes = [
    "./../app/api/orders/route.ts",
    "./../app/api/orders/[id]/route.ts",
    "./../app/api/appointments/route.ts",
    "./../app/api/appointments/[id]/route.ts",
    "./../app/api/contacts/route.ts",
    "./../app/api/contacts/[id]/route.ts",
    "./../app/api/deals/route.ts",
    "./../app/api/deals/[id]/route.ts",
    "./../app/api/inventory/route.ts",
    "./../app/api/products/route.ts",
  ];
  for (const route of routes) {
    const code = await source(route);
    assert.match(code, /import \{ wakeWorkflowEventWorker \} from "@\/lib\/workflow-event-wake"/, route);
    assert.match(code, /wakeWorkflowEventWorker\(\)/, route);
  }
});
