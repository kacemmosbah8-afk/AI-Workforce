import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";

test("CRM pipeline report uses tenant-scoped, currency-separated weighted forecasts and an executive UI", async () => {
  const [runner, reportsApi, page] = await Promise.all([
    readFile(new URL("../app/api/reports/run/route.ts", import.meta.url), "utf8"),
    readFile(new URL("../app/api/reports/route.ts", import.meta.url), "utf8"),
    readFile(new URL("../app/workforce/reports/page.tsx", import.meta.url), "utf8"),
  ]);
  assert.match(runner, /"crm_pipeline"/);
  assert.match(runner, /function sameOrigin/);
  assert.match(runner, /Cross-origin requests are not allowed/);
  assert.ok(runner.includes("Content-Type must be application/json"));
  assert.match(runner, /type === "sales" \|\| type === "crm_pipeline" \? 30/);
  assert.match(runner, /from public\.crm_deals[\s\S]*where workspace_id=\$1/);
  assert.match(runner, /group by currency/);
  assert.match(runner, /amount \* probability \/ 100\.0/);
  assert.match(runner, /won_deals[\s\S]*lost_deals[\s\S]*open_deals/);
  assert.match(runner, /top_deals/);
  assert.ok(!reportsApi.includes('"crm_pipeline"'), "CRM pipeline report scheduling stays disabled until the scheduled SQL aggregator supports it");
  assert.ok(page.includes('run("crm_pipeline")'));
  assert.ok(page.includes("CRM pipeline performance"));
  assert.ok(page.includes("weighted_pipeline_value"));
});
