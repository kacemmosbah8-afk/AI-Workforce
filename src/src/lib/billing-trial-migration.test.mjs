import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";

test("billing metadata persists monthly or annual intervals and trial end dates", async () => {
  const sql = await readFile(new URL("../../migrations/20270101_billing_interval_trial_metadata.sql", import.meta.url), "utf8");
  assert.match(sql, /ADD COLUMN IF NOT EXISTS billing_interval text NOT NULL DEFAULT 'month'/);
  assert.match(sql, /ADD COLUMN IF NOT EXISTS trial_ends_at timestamptz/);
  assert.match(sql, /CHECK \(billing_interval IN \('month','year'\)\)/);
  assert.match(sql, /idx_subscriptions_trial_ends_at/);
});
