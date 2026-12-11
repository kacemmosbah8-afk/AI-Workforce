import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { Pool } from "pg";

const databaseUrl = process.env.MIGRATION_TEST_DATABASE_URL;

test("scheduled report migration serializes concurrent workers and avoids duplicate runs", {
  skip: !databaseUrl,
}, async () => {
  const pool = new Pool({ connectionString: databaseUrl, max: 3, connectionTimeoutMillis: 5000 });
  const setup = await pool.connect();
  let workerA;
  let workerB;
  try {
    await setup.query("DROP SCHEMA public CASCADE; CREATE SCHEMA public; GRANT ALL ON SCHEMA public TO postgres; GRANT USAGE ON SCHEMA public TO PUBLIC;");
    await setup.query(`DO $$ BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='aiw_app') THEN
        EXECUTE 'CREATE ROLE aiw_app NOLOGIN';
      END IF;
    END $$;`);
    await setup.query(`
      CREATE TABLE public.report_schedules (
        id uuid PRIMARY KEY,
        workspace_id uuid NOT NULL,
        name text NOT NULL,
        report_type text NOT NULL,
        frequency text NOT NULL,
        timezone text NOT NULL DEFAULT 'UTC',
        delivery_channel text NOT NULL DEFAULT 'dashboard',
        destination text,
        enabled boolean NOT NULL DEFAULT true,
        next_run_at timestamptz,
        last_run_at timestamptz,
        config jsonb NOT NULL DEFAULT '{}'::jsonb,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now()
      );
      CREATE TABLE public.report_runs (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        workspace_id uuid NOT NULL,
        schedule_id uuid,
        report_type text NOT NULL,
        period_start timestamptz NOT NULL,
        period_end timestamptz NOT NULL,
        status text NOT NULL DEFAULT 'completed',
        report_data jsonb NOT NULL DEFAULT '{}'::jsonb,
        created_at timestamptz NOT NULL DEFAULT now()
      );
      CREATE TABLE public.business_tasks (workspace_id uuid, status text, created_at timestamptz DEFAULT now());
      CREATE TABLE public.appointments (workspace_id uuid, status text, starts_at timestamptz);
      CREATE TABLE public.voice_calls (
        workspace_id uuid, status text, duration_seconds integer,
        to_number text, summary text, created_at timestamptz DEFAULT now()
      );
      CREATE TABLE public.orders (
        workspace_id uuid, status text, total_minor bigint, currency text, created_at timestamptz DEFAULT now()
      );
      CREATE TABLE public.conversations (workspace_id uuid, created_at timestamptz DEFAULT now());
    `);

    const migration = await readFile(
      new URL("../../migrations/20261206_report_scheduler_concurrency.sql", import.meta.url),
      "utf8",
    );
    await setup.query(migration);

    const workspaceId = "10000000-0000-4000-8000-000000000001";
    const scheduleId = "20000000-0000-4000-8000-000000000001";
    await setup.query(
      `INSERT INTO public.report_schedules
        (id,workspace_id,name,report_type,frequency,next_run_at)
       VALUES ($1,$2,'Concurrency test','weekly_summary','weekly',now()-interval '1 minute')`,
      [scheduleId, workspaceId],
    );

    workerA = await pool.connect();
    workerB = await pool.connect();
    await workerA.query("BEGIN");
    await workerA.query("SET ROLE aiw_app");
    await workerB.query("SET ROLE aiw_app");
    const first = await workerA.query("SELECT public.run_due_reports() AS processed");
    assert.equal(first.rows[0].processed, 1);

    // The first worker still owns the schedule row lock. A concurrent worker
    // must skip it rather than producing a second report for the same window.
    const concurrent = await workerB.query("SELECT public.run_due_reports() AS processed");
    assert.equal(concurrent.rows[0].processed, 0);
    await workerA.query("COMMIT");

    // Reset any inherited session role before the test harness verifies rows.
    // This keeps the assertion independent of role state on pooled connections.
    await setup.query("RESET ROLE");
    const runs = await setup.query(
      "SELECT count(*)::int AS count FROM public.report_runs WHERE schedule_id=$1",
      [scheduleId],
    );
    assert.equal(runs.rows[0].count, 1);

    const subsequent = await workerB.query("SELECT public.run_due_reports() AS processed");
    assert.equal(subsequent.rows[0].processed, 0);

    const privileges = await setup.query(`
      SELECT NOT EXISTS (
               SELECT 1
                 FROM pg_proc p, LATERAL aclexplode(coalesce(p.proacl, acldefault('f',p.proowner))) a
                WHERE p.oid='public.run_due_reports()'::regprocedure
                  AND a.grantee=0 AND a.privilege_type='EXECUTE'
             ) AS public_execute,
             has_function_privilege('aiw_app','public.run_due_reports()','EXECUTE') AS app_execute
    `);
    assert.deepEqual(privileges.rows[0], { public_execute: true, app_execute: true });
  } catch (error) {
    if (workerA) await workerA.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    workerA?.release();
    workerB?.release();
    setup.release();
    await pool.end();
  }
});
