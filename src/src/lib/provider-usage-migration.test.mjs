import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";

test("provider usage ledger is append-only, idempotent and tenant-isolated", async () => {
  const sql = await readFile(new URL("../../migrations/20261231_provider_usage_cost_ledger.sql", import.meta.url), "utf8");
  assert.match(sql, /UNIQUE\(workspace_id,provider,idempotency_key\)/);
  assert.match(sql, /ENABLE ROW LEVEL SECURITY/);
  assert.match(sql, /FORCE ROW LEVEL SECURITY/);
  assert.match(sql, /current_setting\('app\.workspace_id',true\)/);
  assert.match(sql, /current_setting\('app\.user_id',true\)/);
  assert.match(sql, /REVOKE UPDATE,DELETE,TRUNCATE/);
  assert.match(sql, /CREATE TRIGGER voice_calls_provider_usage_ledger/);
  assert.match(sql, /NEW.provider_call_id \\|\\| ':minutes'/);
  assert.match(sql, /NEW.provider_cost_cents::numeric\\/100/);
  assert.match(sql, /provider_cost_amount IS NULL/);
  assert.match(sql, /cost_source IN \('unknown','provider_reported','estimated','manual_import'\)/);
});


import { Pool } from "pg";

const databaseUrl = process.env.MIGRATION_TEST_DATABASE_URL;

test("provider usage ledger enforces workspace membership and append-only access in PostgreSQL", {
  skip: !databaseUrl,
}, async () => {
  const pool = new Pool({ connectionString: databaseUrl, max: 1, connectionTimeoutMillis: 5000 });
  const client = await pool.connect();
  try {
    await client.query("DROP SCHEMA public CASCADE; CREATE SCHEMA public; GRANT ALL ON SCHEMA public TO postgres; GRANT USAGE ON SCHEMA public TO PUBLIC;");
    await client.query("DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='aiw_app') THEN CREATE ROLE aiw_app NOLOGIN; END IF; END $$;");
    await client.query(
      `CREATE TABLE public.workspaces(id uuid PRIMARY KEY);
       CREATE TABLE public.workspace_members(
         workspace_id uuid NOT NULL REFERENCES public.workspaces(id),
         user_id uuid NOT NULL,
         status text NOT NULL,
         PRIMARY KEY(workspace_id,user_id)
       );
       GRANT USAGE ON SCHEMA public TO aiw_app;
       GRANT SELECT ON public.workspace_members TO aiw_app;`
    );
    const migration = await readFile(new URL("../../migrations/20261231_provider_usage_cost_ledger.sql", import.meta.url), "utf8");
    await client.query(migration);

    const w1="10000000-0000-4000-8000-000000000001";
    const w2="10000000-0000-4000-8000-000000000002";
    const u1="20000000-0000-4000-8000-000000000001";
    await client.query("INSERT INTO public.workspaces(id) VALUES($1),($2)",[w1,w2]);
    await client.query("INSERT INTO public.workspace_members(workspace_id,user_id,status) VALUES($1,$2,'active')",[w1,u1]);

    await client.query("SET ROLE aiw_app");
    await client.query("SELECT set_config('app.workspace_id',$1,false),set_config('app.user_id',$2,false)",[w1,u1]);
    const inserted = await client.query(
      `INSERT INTO public.provider_usage_events
        (workspace_id,provider,service,metric_key,quantity,unit,idempotency_key,period_start,period_end)
       VALUES($1,'neon_ai_gateway','llm','inference_requests',1,'request','request-1','2026-12-01','2027-01-01')
       RETURNING id`,
      [w1],
    );
    assert.ok(inserted.rows[0]?.id);
    assert.equal((await client.query("SELECT id FROM public.provider_usage_events")).rowCount,1);

    await assert.rejects(
      client.query(
        `INSERT INTO public.provider_usage_events
          (workspace_id,provider,service,metric_key,quantity,unit,idempotency_key,period_start,period_end)
         VALUES($1,'neon_ai_gateway','llm','inference_requests',1,'request','cross-tenant','2026-12-01','2027-01-01')`,
        [w2],
      ),
      /row-level security/i,
    );
    await assert.rejects(
      client.query("UPDATE public.provider_usage_events SET quantity=2 WHERE id=$1",[inserted.rows[0].id]),
      /permission denied/i,
    );
  } finally {
    await client.query("RESET ROLE").catch(()=>undefined);
    client.release();
    await pool.end();
  }
});
