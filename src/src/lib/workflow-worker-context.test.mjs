import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";

test("scheduled and event workflow workers establish an active tenant actor before executing actions", async () => {
  const [scheduled, events] = await Promise.all([
    readFile(new URL("../app/api/cron/workflows/route.ts", import.meta.url), "utf8"),
    readFile(new URL("../app/api/cron/workflow-events/route.ts", import.meta.url), "utf8"),
  ]);
  for (const source of [scheduled, events]) {
    assert.match(source, /from public\.workspace_members[\s\S]{0,220}status='active'/);
    assert.match(source, /set_config\('app\.workspace_id',[\s\S]{0,100}set_config\('app\.user_id'/);
    assert.match(source, /no active member/i);
  }
  assert.match(scheduled, /order by case role when 'owner' then 0 when 'admin' then 1 else 2 end/);
  assert.match(events, /order by case role when 'owner' then 0 when 'admin' then 1 else 2 end/);
});


test("all workflow workers persist only approved user-safe failure messages", async () => {
  const sources = await Promise.all([
    readFile(new URL("../app/api/workflows/[id]/run/route.ts", import.meta.url), "utf8"),
    readFile(new URL("../app/api/cron/workflows/route.ts", import.meta.url), "utf8"),
    readFile(new URL("../app/api/cron/workflow-events/route.ts", import.meta.url), "utf8"),
  ]);
  for (const source of sources) {
    assert.match(source, /safeWorkflowError/);
  }
});
