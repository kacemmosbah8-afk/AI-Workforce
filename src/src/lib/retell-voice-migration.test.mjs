import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { Pool } from "pg";

const databaseUrl = process.env.MIGRATION_TEST_DATABASE_URL;

test("Retell lifecycle migration stores idempotent call events and meters analyzed minutes", {
  skip: !databaseUrl,
}, async () => {
  const pool = new Pool({ connectionString: databaseUrl, max: 2, connectionTimeoutMillis: 5000 });
  const setup = await pool.connect();
  try {
    await setup.query("DROP SCHEMA public CASCADE; CREATE SCHEMA public; GRANT ALL ON SCHEMA public TO postgres; GRANT USAGE ON SCHEMA public TO PUBLIC;");
    await setup.query(`DO $$ BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='aiw_app') THEN
        EXECUTE 'CREATE ROLE aiw_app NOLOGIN';
      END IF;
    END $$;`);
    await setup.query(`
      CREATE TABLE public.plans(plan_key text PRIMARY KEY, features jsonb NOT NULL DEFAULT '{}'::jsonb, is_active boolean NOT NULL DEFAULT true);\n      CREATE TABLE public.workspaces(id uuid PRIMARY KEY, name text NOT NULL, plan_key text NOT NULL, deleted_at timestamptz);
      CREATE TABLE public.agents(
        id uuid PRIMARY KEY, workspace_id uuid NOT NULL REFERENCES public.workspaces(id),
        settings jsonb NOT NULL DEFAULT '{}'::jsonb, created_at timestamptz NOT NULL DEFAULT now(),
        deleted_at timestamptz, UNIQUE(workspace_id,id)
      );
      CREATE TABLE public.contacts(id uuid PRIMARY KEY, workspace_id uuid NOT NULL, phone text, name text, updated_at timestamptz NOT NULL DEFAULT now());\n      CREATE TABLE public.voice_calls(
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        workspace_id uuid NOT NULL REFERENCES public.workspaces(id),
        agent_id uuid, contact_id uuid, provider text NOT NULL, provider_call_id text,
        direction text NOT NULL CHECK(direction IN ('inbound','outbound')),
        from_number text, to_number text,
        status text NOT NULL DEFAULT 'queued' CHECK(status IN ('queued','ringing','in_progress','completed','failed','transferred','no_answer')),
        started_at timestamptz, ended_at timestamptz,
        duration_seconds integer NOT NULL DEFAULT 0 CHECK(duration_seconds>=0),
        transcript text, summary text, sentiment text, recording_url text, outcome text,
        metadata jsonb NOT NULL DEFAULT '{}'::jsonb, created_at timestamptz NOT NULL DEFAULT now()
      );
      CREATE UNIQUE INDEX voice_calls_provider_call_id_key ON public.voice_calls(provider,provider_call_id) WHERE provider_call_id IS NOT NULL;
      CREATE TABLE public.usage_records(
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        workspace_id uuid NOT NULL REFERENCES public.workspaces(id),
        agent_id uuid, metric_key text NOT NULL, quantity bigint NOT NULL DEFAULT 1,
        unit text NOT NULL DEFAULT 'count', period_start timestamptz NOT NULL, period_end timestamptz NOT NULL,
        metadata jsonb NOT NULL DEFAULT '{}'::jsonb, created_at timestamptz NOT NULL DEFAULT now()
      );
    `);

    const migration = await readFile(new URL("../../migrations/20261212_retell_voice_lifecycle.sql", import.meta.url), "utf8");
    assert.match(migration, /CREATE OR REPLACE FUNCTION public\.ingest_retell_call_event\(p_event jsonb\)/);
    await setup.query(migration);

    const workspaceId = "10000000-0000-4000-8000-000000000001";
    const agentId = "20000000-0000-4000-8000-000000000001";
    await setup.query("INSERT INTO public.plans(plan_key,features) VALUES($1,$2::jsonb)", ["pro", JSON.stringify({ voice: true })]);
    await setup.query("INSERT INTO public.workspaces(id,name,plan_key) VALUES($1,'Test workspace','pro')", [workspaceId]);
    await setup.query(
      "INSERT INTO public.agents(id,workspace_id,settings) VALUES($1,$2,$3::jsonb)",
      [agentId, workspaceId, JSON.stringify({ retell_agent_id: "agent_test1234", retell_from_number: "+15550001111" })],
    );

    await setup.query("INSERT INTO public.contacts(id,workspace_id,phone,name) VALUES($1,$2,$3,$4)", [
      "30000000-0000-4000-8000-000000000001", workspaceId, "+15550003333", "Alex Customer",
    ]);
    const inbound = { event: "call_inbound", call_inbound: {
      call_id: "call_inbound_001", from_number: "+15550003333", to_number: "+15550001111",
    }};
    const routed = await setup.query("SELECT public.resolve_retell_inbound_call($1::jsonb) AS response", [JSON.stringify(inbound)]);
    assert.equal(routed.rows[0].response.call_inbound.override_agent_id, "agent_test1234");
    assert.equal(routed.rows[0].response.call_inbound.dynamic_variables.customer_name, "Alex Customer");
    await setup.query("SELECT public.resolve_retell_inbound_call($1::jsonb)", [JSON.stringify(inbound)]);
    const inboundCall = await setup.query("SELECT direction,status,contact_id FROM public.voice_calls WHERE provider_call_id='call_inbound_001'");
    assert.deepEqual(inboundCall.rows[0], {
      direction: "inbound", status: "ringing", contact_id: "30000000-0000-4000-8000-000000000001",
    });
    const rejected = await setup.query(
      "SELECT public.resolve_retell_inbound_call($1::jsonb) AS response",
      [JSON.stringify({ event: "call_inbound", call_inbound: { call_id: "call_unmapped", from_number: "+15550003333", to_number: "+15550009999" } })],
    );
    assert.equal(rejected.rows[0].response.call_inbound.reject, true);

    const started = { event: "call_started", call: {
      call_id: "call_test_001", agent_id: "agent_test1234", from_number: "+15550001111",
      to_number: "+15550002222", call_status: "ongoing", start_timestamp: 1796150000000,
    }};
    await setup.query("SELECT public.ingest_retell_call_event($1::jsonb)", [JSON.stringify(started)]);
    await setup.query("SELECT public.ingest_retell_call_event($1::jsonb)", [JSON.stringify(started)]);

    const ended = { event: "call_ended", call: {
      ...started.call, call_status: "ended", end_timestamp: 1796150120000, duration_ms: 120000,
      recording_url: "https://recordings.example.test/call_test_001",
    }};
    await setup.query("SELECT public.ingest_retell_call_event($1::jsonb)", [JSON.stringify(ended)]);

    const analyzed = { event: "call_analyzed", call: {
      ...ended.call, transcript: "Customer asked about an appointment.",
      transcript_object: [{ role: "user", content: "I need an appointment." }],
      call_analysis: { call_summary: "Customer requested an appointment.", user_sentiment: "Positive", call_successful: true },
      call_cost: 125,
    }};
    await setup.query("SELECT public.ingest_retell_call_event($1::jsonb)", [JSON.stringify(analyzed)]);
    await setup.query("SELECT public.ingest_retell_call_event($1::jsonb)", [JSON.stringify(analyzed)]);

    const call = await setup.query(
      "SELECT workspace_id,agent_id,direction,status,duration_seconds,transcript,summary,sentiment,outcome,recording_url,provider_cost_cents,transcript_object,call_analysis FROM public.voice_calls WHERE provider='retell' AND provider_call_id='call_test_001'",
    );
    assert.equal(call.rows.length, 1);
    assert.equal(call.rows[0].workspace_id, workspaceId);
    assert.equal(call.rows[0].agent_id, agentId);
    assert.equal(call.rows[0].direction, "outbound");
    assert.equal(call.rows[0].status, "completed");
    assert.equal(call.rows[0].duration_seconds, 120);
    assert.equal(call.rows[0].summary, "Customer requested an appointment.");
    assert.equal(call.rows[0].sentiment, "Positive");
    assert.equal(call.rows[0].outcome, "successful");
    assert.equal(call.rows[0].provider_cost_cents, "125");
    assert.equal(call.rows[0].transcript_object[0].role, "user");

    const events = await setup.query("SELECT count(*)::int AS count FROM public.voice_call_events");
    assert.equal(events.rows[0].count, 4);
    const usage = await setup.query("SELECT metric_key,quantity,unit FROM public.usage_records");
    assert.deepEqual(usage.rows, [{ metric_key: "voice_minutes", quantity: "2", unit: "minute" }]);

    const privileges = await setup.query(`
      SELECT NOT EXISTS (
        SELECT 1 FROM pg_proc p, LATERAL aclexplode(coalesce(p.proacl, acldefault('f',p.proowner))) a
        WHERE p.oid='public.ingest_retell_call_event(jsonb)'::regprocedure
          AND a.grantee=0 AND a.privilege_type='EXECUTE'
      ) AS public_execute,
      has_function_privilege('aiw_app','public.ingest_retell_call_event(jsonb)','EXECUTE') AS app_execute,
      NOT has_table_privilege('aiw_app','public.voice_call_events','INSERT') AS app_cannot_insert_events,\n      NOT has_table_privilege('aiw_app','public.voice_call_events','SELECT') AS app_cannot_read_event_ledger
    `);
    assert.deepEqual(privileges.rows[0], { public_execute: true, app_execute: true, app_cannot_insert_events: true, app_cannot_read_event_ledger: true });
  } finally {
    setup.release();
    await pool.end();
  }
});
