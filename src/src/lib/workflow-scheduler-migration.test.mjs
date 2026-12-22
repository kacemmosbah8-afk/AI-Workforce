import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { Pool } from "pg";

const databaseUrl = process.env.MIGRATION_TEST_DATABASE_URL;

test("workflow scheduler migration claims due rows once and preserves timezone recurrence", {
  skip: !databaseUrl,
}, async () => {
  const pool = new Pool({ connectionString: databaseUrl, max: 3, connectionTimeoutMillis: 5000 });
  const setup = await pool.connect();
  await setup.query("SET ROLE aiw_preview");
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
      CREATE TABLE public.workflows (
        id uuid PRIMARY KEY,
        workspace_id uuid NOT NULL,
        name text NOT NULL,
        description text,
        trigger_type text NOT NULL DEFAULT 'manual',
        enabled boolean NOT NULL DEFAULT false,
        definition jsonb NOT NULL DEFAULT '{}'::jsonb,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now()
      );
    `);
    const migration = await readFile(
      new URL("../../migrations/20261210_workflow_scheduler.sql", import.meta.url),
      "utf8",
    );
    await setup.query(migration);
    await setup.query("GRANT SELECT, UPDATE ON public.workflows TO aiw_app");

    const workspaceId = "10000000-0000-4000-8000-000000000001";
    const workflowId = "20000000-0000-4000-8000-000000000001";
    await setup.query(
      `INSERT INTO public.workflows
        (id,workspace_id,name,trigger_type,enabled,definition,schedule_frequency,schedule_timezone,next_run_at)
       VALUES ($1,$2,'Scheduled task','scheduled',true,'{"steps":[{"type":"create_task","title":"Follow up"}]}'::jsonb,'daily','America/New_York',now()-interval '1 minute')`,
      [workflowId, workspaceId],
    );

    workerA = await pool.connect();
    workerB = await pool.connect();
    await workerA.query("BEGIN");
    await workerA.query("SET LOCAL ROLE aiw_app");
    await workerB.query("BEGIN");
    await workerB.query("SET LOCAL ROLE aiw_app");
    const first = await workerA.query("SELECT workflow_id FROM public.claim_due_workflows(10)");
    assert.equal(first.rows.length, 1);
    await workerA.query(
      "UPDATE public.workflows SET next_run_at=public.next_workflow_run(schedule_frequency,schedule_timezone,next_run_at,clock_timestamp()) WHERE id=$1",
      [workflowId],
    );

    const concurrent = await workerB.query("SELECT workflow_id FROM public.claim_due_workflows(10)");
    assert.equal(concurrent.rows.length, 0);
    await workerA.query("COMMIT");

    const subsequent = await workerB.query("SELECT workflow_id FROM public.claim_due_workflows(10)");
    assert.equal(subsequent.rows.length, 0);
    await workerB.query("COMMIT");

    const dst = await setup.query(
      "SELECT public.next_workflow_run('daily','America/New_York','2027-03-13T13:00:00Z','2027-03-13T13:00:00Z') AS next_at",
    );
    assert.equal(new Date(dst.rows[0].next_at).toISOString(), "2027-03-14T12:00:00.000Z");

    await assert.rejects(
      () => setup.query(
        `INSERT INTO public.workflows(id,workspace_id,name,trigger_type,enabled,definition)
         VALUES ('30000000-0000-4000-8000-000000000001',$1,'Invalid scheduled','scheduled',true,'{}'::jsonb)`,
        [workspaceId],
      ),
      (error) => error.code === "23514",
    );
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
