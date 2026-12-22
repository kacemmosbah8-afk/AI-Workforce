import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";

test("all outbound channels share the plan message allowance", async () => {
  const sql = await readFile(new URL("../../migrations/20270102_shared_outbound_message_quota.sql", import.meta.url), "utf8");
  assert.match(sql, /outbound_messages_per_month/);
  assert.match(sql, /whatsapp_messages_per_month/);
  assert.match(sql, /channel_usage_backfill/);
  assert.match(sql, /coalesce\(\(limits->>'whatsapp_messages_per_month'\)::bigint,0\)/);
  assert.match(sql, /RAISE EXCEPTION 'Shared outbound message quota missing/);
});


import { Pool } from "pg";

const databaseUrl = process.env.MIGRATION_TEST_DATABASE_URL;

test("shared outbound quota backfills current-month channel usage and is rerunnable", {
  skip: !databaseUrl,
}, async () => {
  const pool = new Pool({ connectionString: databaseUrl, max: 1, connectionTimeoutMillis: 5000 });
  const client = await pool.connect();
  try {
    await client.query("DROP SCHEMA public CASCADE; CREATE SCHEMA public; GRANT ALL ON SCHEMA public TO postgres;");
    await client.query(
      `CREATE TABLE public.plans(plan_key text PRIMARY KEY,limits jsonb NOT NULL);
       CREATE TABLE public.usage_records(
         id bigserial PRIMARY KEY,
         workspace_id uuid NOT NULL,
         metric_key text NOT NULL,
         quantity numeric NOT NULL,
         unit text NOT NULL,
         period_start timestamptz NOT NULL,
         period_end timestamptz NOT NULL,
         metadata jsonb NOT NULL DEFAULT '{}'::jsonb
       );`
    );
    await client.query(
      `INSERT INTO public.plans(plan_key,limits) VALUES
        ('free','{"whatsapp_messages_per_month":250}'::jsonb),
        ('starter','{"whatsapp_messages_per_month":3000}'::jsonb),
        ('pro','{"whatsapp_messages_per_month":20000}'::jsonb),
        ('business','{"whatsapp_messages_per_month":100000}'::jsonb)`
    );
    const workspaceId="10000000-0000-4000-8000-000000000001";
    await client.query(
      `INSERT INTO public.usage_records(workspace_id,metric_key,quantity,unit,period_start,period_end)
       VALUES
        ($1,'whatsapp_messages',2,'message',date_trunc('month',now()),date_trunc('month',now())+interval '1 month'),
        ($1,'instagram_messages',3,'message',date_trunc('month',now()),date_trunc('month',now())+interval '1 month'),
        ($1,'email_messages',4,'message',date_trunc('month',now()),date_trunc('month',now())+interval '1 month')`,
      [workspaceId],
    );
    const migration = await readFile(new URL("../../migrations/20270102_shared_outbound_message_quota.sql", import.meta.url), "utf8");
    await client.query(migration);
    const plan = await client.query("SELECT limits->>'outbound_messages_per_month' AS quota FROM public.plans WHERE plan_key='starter'");
    assert.equal(plan.rows[0]?.quota, "3000");
    const usage = await client.query(
      "SELECT sum(quantity)::int AS total,count(*)::int AS rows FROM public.usage_records WHERE workspace_id=$1 AND metric_key='outbound_messages'",
      [workspaceId],
    );
    assert.equal(usage.rows[0]?.total, 9);
    assert.equal(usage.rows[0]?.rows, 1);
    await client.query(migration);
    const rerun = await client.query(
      "SELECT sum(quantity)::int AS total,count(*)::int AS rows FROM public.usage_records WHERE workspace_id=$1 AND metric_key='outbound_messages'",
      [workspaceId],
    );
    assert.equal(rerun.rows[0]?.total, 9);
    assert.equal(rerun.rows[0]?.rows, 1);
  } finally {
    client.release();
    await pool.end();
  }
});
