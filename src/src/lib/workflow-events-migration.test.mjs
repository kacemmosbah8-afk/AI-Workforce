import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { Pool } from "pg";

const databaseUrl = process.env.MIGRATION_TEST_DATABASE_URL;

test("event workflow migration enqueues inserts and claims events once across workers", {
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
      CREATE TABLE public.workflow_runs (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        workspace_id uuid NOT NULL,
        workflow_id uuid NOT NULL,
        status text NOT NULL,
        input jsonb NOT NULL DEFAULT '{}'::jsonb,
        output jsonb NOT NULL DEFAULT '[]'::jsonb,
        error text,
        started_at timestamptz,
        finished_at timestamptz,
        created_at timestamptz NOT NULL DEFAULT now()
      );
      CREATE TABLE public.orders (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), workspace_id uuid NOT NULL, status text DEFAULT 'new');
      CREATE TABLE public.appointments (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), workspace_id uuid NOT NULL, source text);
      CREATE TABLE public.workspace_members (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        workspace_id uuid NOT NULL,
        user_id uuid NOT NULL,
        status text NOT NULL DEFAULT 'active',
        UNIQUE(workspace_id,user_id)
      );
      CREATE TABLE public.contacts (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), workspace_id uuid NOT NULL, name text DEFAULT 'Visitor', updated_at timestamptz NOT NULL DEFAULT now());
      CREATE TABLE public.crm_deals (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(), workspace_id uuid NOT NULL,
        contact_id uuid, title text NOT NULL DEFAULT 'Opportunity', amount numeric(14,2) NOT NULL DEFAULT 0,
        currency text NOT NULL DEFAULT 'USD', stage text NOT NULL DEFAULT 'lead', probability integer NOT NULL DEFAULT 10,
        expected_close_date date, source text, owner_user_id uuid, created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now()
      );
    `);

    const scheduler = await readFile(new URL("../../migrations/20261210_workflow_scheduler.sql", import.meta.url), "utf8");
    await setup.query(scheduler);
    const migration = await readFile(new URL("../../migrations/20261211_workflow_events.sql", import.meta.url), "utf8");
    await setup.query(migration);
    const updateEvents = await readFile(new URL("../../migrations/20261217_workflow_update_events.sql", import.meta.url), "utf8");
    await setup.query(updateEvents);
    const crmPipeline = await readFile(new URL("../../migrations/20261218_crm_pipeline.sql", import.meta.url), "utf8");
    await setup.query(crmPipeline);
    const dealEvents = await readFile(new URL("../../migrations/20261230_crm_deal_workflow_events.sql", import.meta.url), "utf8");
    await setup.query(dealEvents);

    const workspaceId = "10000000-0000-4000-8000-000000000001";
    const workflowId = "20000000-0000-4000-8000-000000000001";
    await setup.query(
      `INSERT INTO public.workflows(id,workspace_id,name,trigger_type,enabled,definition,event_type)
       VALUES($1,$2,'Order follow-up','event',true,'{"steps":[{"type":"create_task","title":"Follow up"}]}'::jsonb,'order.created')`,
      [workflowId, workspaceId],
    );
    await setup.query("INSERT INTO public.orders(workspace_id) VALUES($1)", [workspaceId]);

    const queued = await setup.query(
      "SELECT id,event_type,payload FROM public.workflow_event_queue WHERE workspace_id=$1",
      [workspaceId],
    );
    assert.equal(queued.rows.length, 1);
    assert.equal(queued.rows[0].event_type, "order.created");
    assert.ok(queued.rows[0].payload.record_id);
    await setup.query("INSERT INTO public.appointments(workspace_id,source) VALUES($1,$2)", [workspaceId, "workflow"]);
    await setup.query("UPDATE public.orders SET status='confirmed' WHERE workspace_id=$1", [workspaceId]);
    await setup.query("INSERT INTO public.contacts(workspace_id) VALUES($1)", [workspaceId]);
    await setup.query("UPDATE public.contacts SET name='Updated visitor',lifecycle_stage='qualified' WHERE workspace_id=$1", [workspaceId]);
    await setup.query("UPDATE public.appointments SET source=$2 WHERE workspace_id=$1", [workspaceId, "manual"]);
    const afterWorkflowAppointment = await setup.query("SELECT event_type FROM public.workflow_event_queue WHERE workspace_id=$1 ORDER BY event_type", [workspaceId]);
    assert.deepEqual(afterWorkflowAppointment.rows.map((row) => row.event_type), [
      "appointment.updated", "contact.created", "contact.updated", "order.created", "order.updated",
    ]);
    await setup.query(
      `INSERT INTO public.workflows(id,workspace_id,name,trigger_type,enabled,definition,event_type)
       VALUES(gen_random_uuid(),$1,'Deal follow-up','event',true,'{"steps":[{"type":"create_task","title":"Follow up on opportunity"}]}'::jsonb,'deal.created')`,
      [workspaceId],
    );
    await setup.query("INSERT INTO public.crm_deals(workspace_id,title,amount,stage) VALUES($1,'New opportunity',1250,'lead')", [workspaceId]);
    await setup.query("UPDATE public.crm_deals SET title='Qualified opportunity',stage='qualified',updated_at=now() WHERE workspace_id=$1", [workspaceId]);
    const dealEventsQueued = await setup.query(
      "SELECT event_type,payload FROM public.workflow_event_queue WHERE workspace_id=$1 AND event_type LIKE 'deal.%' ORDER BY event_type",
      [workspaceId],
    );
    assert.deepEqual(dealEventsQueued.rows.map((row) => row.event_type), ["deal.created", "deal.updated"]);
    assert.ok(dealEventsQueued.rows.every((row) => row.payload.record_id && row.payload.deal?.id));
    assert.equal(dealEventsQueued.rows[0].payload.deal.title, "New opportunity");
    assert.equal(dealEventsQueued.rows[0].payload.deal.amount, 1250);
    assert.equal(dealEventsQueued.rows[0].payload.deal.stage, "lead");
    assert.equal(dealEventsQueued.rows[1].payload.deal.title, "Qualified opportunity");
    assert.equal(dealEventsQueued.rows[1].payload.deal.stage, "qualified");

    workerA = await pool.connect();
    workerB = await pool.connect();
    await workerA.query("BEGIN");
    await workerA.query("SET LOCAL ROLE aiw_app");
    await workerB.query("BEGIN");
    await workerB.query("SET LOCAL ROLE aiw_app");
    const first = await workerA.query("SELECT event_id FROM public.claim_due_workflow_events(10)");
    assert.equal(first.rows.length, 7);
    const concurrent = await workerB.query("SELECT event_id FROM public.claim_due_workflow_events(10)");
    assert.equal(concurrent.rows.length, 0);
    await workerA.query("COMMIT");
    const subsequent = await workerB.query("SELECT event_id FROM public.claim_due_workflow_events(10)");
    assert.equal(subsequent.rows.length, 7);
    await workerB.query("COMMIT");
    const eventId = queued.rows[0].id;
    await setup.query(
      "INSERT INTO public.workflow_runs(workspace_id,workflow_id,event_id,status) VALUES($1,$2,$3,'completed')",
      [workspaceId, workflowId, eventId],
    );
    await assert.rejects(
      () => setup.query(
        "INSERT INTO public.workflow_runs(workspace_id,workflow_id,event_id,status) VALUES($1,$2,$3,'completed')",
        [workspaceId, workflowId, eventId],
      ),
      (error) => error.code === "23505",
    );

    const privileges = await setup.query(`
      SELECT NOT EXISTS (
        SELECT 1 FROM pg_proc p, LATERAL aclexplode(coalesce(p.proacl, acldefault('f',p.proowner))) a
        WHERE p.oid='public.claim_due_workflow_events(integer)'::regprocedure
          AND a.grantee=0 AND a.privilege_type='EXECUTE'
      ) AS public_execute,
      has_function_privilege('aiw_app','public.claim_due_workflow_events(integer)','EXECUTE') AS app_execute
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


test("CRM deal lifecycle triggers are exposed consistently and close dates use strict ISO validation", async () => {
  const [api, builder, executor, migration] = await Promise.all([
    readFile(new URL("../app/api/workflows/route.ts", import.meta.url), "utf8"),
    readFile(new URL("../app/workforce/automations/page.tsx", import.meta.url), "utf8"),
    readFile(new URL("./workflow-executor.ts", import.meta.url), "utf8"),
    readFile(new URL("../../migrations/20261230_crm_deal_workflow_events.sql", import.meta.url), "utf8"),
  ]);
  for (const eventType of ["deal.created", "deal.updated"]) {
    assert.ok(api.includes(eventType), `Workflow API must accept ${eventType}`);
    assert.ok(builder.includes(eventType), `Workflow builder must expose ${eventType}`);
    assert.ok(migration.includes(eventType), `Database must enqueue ${eventType}`);
  }
  assert.match(migration, /SECURITY DEFINER[\s\S]*SET search_path=pg_catalog,public/);
  assert.match(migration, /'deal',jsonb_build_object\([\s\S]*'title',NEW.title[\s\S]*'stage',NEW.stage/);
  assert.match(api, /!\s*\/\^\\d\{4\}-\\d\{2\}-\\d\{2\}\$\//);
  assert.match(executor, /!\s*\/\^\\d\{4\}-\\d\{2\}-\\d\{2\}\$\//);
  assert.ok(api.includes('if (step.type === "condition")'));
  assert.ok(api.includes("then_steps: thenSteps, else_steps: elseSteps"));
  assert.ok(api.includes("numericOperator &&"));
  assert.ok(api.includes("select id,name,email,phone from public.contacts"));
  assert.ok(builder.includes("Start with a proven workflow"));
  assert.ok(builder.includes("Choose a customer from CRM"));
  assert.ok(builder.includes("View details"));
  assert.ok(builder.includes("Completed actions"));
  assert.ok(builder.includes("What failed"));
});
