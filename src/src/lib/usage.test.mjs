import assert from "node:assert/strict";
import { test } from "node:test";
import {
  assertPlanLimit,
  assertPlanFeature,
  assertActiveAgentLimit,
  assertWorkflowCountLimit,
  assertKnowledgeStorageLimit,
  assertChannelLimit,
  PlanLimitError,
  WorkspaceSubscriptionPausedError,
} from "./usage.ts";

test("usage limits allow actions below the monthly allowance", async () => {
  let calls = 0;
  const client = { async query(sql) {
    if (String(sql).includes("select status from public.subscriptions")) return { rows: [{ status: "active" }] };
    if (String(sql).includes("pg_advisory_xact_lock")) return { rows: [] };
    calls += 1;
    if (calls === 1) return { rows: [{ limits: { ai_requests_per_month: 10 } }] };
    return { rows: [{ used: "8" }] };
  } };
  const result = await assertPlanLimit(client, "workspace", "ai_requests_per_month", "ai_requests", 2);
  assert.equal(result.remaining, 2);
});

test("usage limits fail closed at the exact quota boundary", async () => {
  let calls = 0;
  const client = { async query(sql) {
    if (String(sql).includes("select status from public.subscriptions")) return { rows: [{ status: "active" }] };
    if (String(sql).includes("pg_advisory_xact_lock")) return { rows: [] };
    calls += 1;
    if (calls === 1) return { rows: [{ limits: { ai_requests_per_month: 10 } }] };
    return { rows: [{ used: "10" }] };
  } };
  await assert.rejects(
    () => assertPlanLimit(client, "workspace", "ai_requests_per_month", "ai_requests", 1),
    (error) => error instanceof PlanLimitError && error.limit === 10 && error.used === 10,
  );
});

test("missing plan limits fail closed rather than granting unlimited usage", async () => {
  const client = { async query(sql) { return String(sql).includes("pg_advisory_xact_lock") ? { rows: [] } : { rows: [{ limits: {} }] }; } };
  await assert.rejects(
    () => assertPlanLimit(client, "workspace", "ai_requests_per_month", "ai_requests", 1),
    /not configured/,
  );
});

test("active employee count is checked before creating another employee", async () => {
  let calls = 0;
  const client = { async query(sql) {
    if (String(sql).includes("select status from public.subscriptions")) return { rows: [{ status: "active" }] };
    if (String(sql).includes("pg_advisory_xact_lock")) return { rows: [] };
    calls += 1;
    if (calls === 1) return { rows: [{ limit_value: "1" }] };
    return { rows: [{ used: 1 }] };
  } };
  await assert.rejects(
    () => assertActiveAgentLimit(client, "workspace"),
    (error) => error instanceof PlanLimitError && error.limitKey === "active_agents",
  );
});

test("workflow count is checked against the plan maximum", async () => {
  let calls = 0;
  const client = { async query(sql) {
    if (String(sql).includes("select status from public.subscriptions")) return { rows: [{ status: "active" }] };
    if (String(sql).includes("pg_advisory_xact_lock")) return { rows: [] };
    calls += 1;
    if (calls === 1) return { rows: [{ limit_value: "2" }] };
    return { rows: [{ used: 2 }] };
  } };
  await assert.rejects(
    () => assertWorkflowCountLimit(client, "workspace"),
    (error) => error instanceof PlanLimitError && error.limitKey === "max_workflows",
  );
});

test("knowledge storage quota includes existing tenant storage", async () => {
  let calls = 0;
  const client = { async query(sql) {
    if (String(sql).includes("select status from public.subscriptions")) return { rows: [{ status: "active" }] };
    if (String(sql).includes("pg_advisory_xact_lock")) return { rows: [] };
    calls += 1;
    if (calls === 1) return { rows: [{ limit_value: "1000" }] };
    return { rows: [{ used: "900" }] };
  } };
  await assert.rejects(
    () => assertKnowledgeStorageLimit(client, "workspace", 101),
    (error) => error instanceof PlanLimitError && error.limitKey === "knowledge_storage_bytes",
  );
});

test("monthly quota checks acquire a workspace-and-metric transaction lock before reading usage", async () => {
  const calls = [];
  const client = { async query(sql, params) {
    calls.push({ sql: String(sql), params });
    if (String(sql).includes("select status from public.subscriptions")) return { rows: [{ status: "active" }] };
    if (String(sql).includes("pg_advisory_xact_lock")) return { rows: [] };
    if (String(sql).includes("select p.limits")) return { rows: [{ limits: { ai_requests_per_month: 5 } }] };
    if (String(sql).includes("sum(quantity)")) return { rows: [{ used: "2" }] };
    throw new Error("Unexpected query: " + sql);
  } };
  const result = await assertPlanLimit(client, "workspace-a", "ai_requests_per_month", "ai_requests", 1);
  assert.equal(result.remaining, 3);
  assert.match(calls[1].sql, /pg_advisory_xact_lock/);
  assert.deepEqual(calls[1].params, ["workspace-a:quota:ai_requests"]);
  assert.match(calls[3].sql, /sum\(quantity\)/);
});


test("channel quota serializes connection checks and recognizes an existing account", async () => {
  const calls = [];
  const client = { async query(sql, params) {
    calls.push({ sql: String(sql), params });
    if (String(sql).includes("select status from public.subscriptions")) return { rows: [{ status: "active" }] };
    if (String(sql).includes("pg_advisory_xact_lock")) return { rows: [] };
    if (String(sql).includes("limit_value")) return { rows: [{ limit_value: "1" }] };
    if (String(sql).includes("select id from public.channel_accounts")) return { rows: [{ id: "existing-account" }] };
    throw new Error("Unexpected query: " + sql);
  } };
  const result = await assertChannelLimit(client, "workspace-a", "whatsapp", "phone-123");
  assert.equal(result.limit, 1);
  assert.equal(calls.length, 4);
  assert.match(calls[1].sql, /pg_advisory_xact_lock/);
  assert.deepEqual(calls[1].params, ["workspace-a:quota:channels"]);
  assert.match(calls[3].sql, /external_account_id/);
});

test("plan feature gates reject disabled features and allow enabled features", async () => {
  const disabled = { async query() { return { rows: [{ enabled: false }] }; } };
  await assert.rejects(
    () => assertPlanFeature(disabled, "workspace-a", "voice"),
    (error) => error.code === "PLAN_FEATURE_REQUIRED" && error.feature === "voice",
  );
  const enabled = { async query() { return { rows: [{ enabled: true }] }; } };
  await assert.doesNotReject(() => assertPlanFeature(enabled, "workspace-a", "voice"));
});


test("paused subscriptions reject quota-backed writes with a stable read-only error", async () => {
  const client = { async query(sql) {
    if (String(sql).includes("select status from public.subscriptions")) return { rows: [{ status: "paused" }] };
    throw new Error("No quota query should run for a paused subscription.");
  } };
  await assert.rejects(
    () => assertPlanLimit(client, "workspace-a", "ai_requests_per_month", "ai_requests", 1),
    (error) => error instanceof WorkspaceSubscriptionPausedError &&
      error.code === "WORKSPACE_SUBSCRIPTION_PAUSED" &&
      /Resume billing/.test(error.message),
  );
});
