import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { Pool } from "pg";

const databaseUrl = process.env.MIGRATION_TEST_DATABASE_URL;

test("orchestration trace migration enforces tenant scope, bounded results and immutable terminal runs", {
  skip: !databaseUrl,
}, async () => {
  const pool = new Pool({ connectionString: databaseUrl, max: 1, connectionTimeoutMillis: 5000 });
  const client = await pool.connect();
  try {
    await client.query("DROP SCHEMA public CASCADE; CREATE SCHEMA public; GRANT ALL ON SCHEMA public TO postgres; GRANT USAGE ON SCHEMA public TO PUBLIC;");
    await client.query("DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='aiw_app') THEN CREATE ROLE aiw_app NOLOGIN; END IF; END $$;");
    await client.query(
      "CREATE TABLE public.agents (workspace_id uuid NOT NULL,id uuid NOT NULL,PRIMARY KEY (workspace_id,id));" +
      "CREATE TABLE public.conversations (workspace_id uuid NOT NULL,id uuid NOT NULL,PRIMARY KEY (workspace_id,id));" +
      "CREATE TABLE public.workspace_members (workspace_id uuid NOT NULL,user_id uuid NOT NULL,status text NOT NULL,role text NOT NULL,PRIMARY KEY (workspace_id,user_id));" +
      "GRANT USAGE ON SCHEMA public TO aiw_app; GRANT SELECT ON public.workspace_members TO aiw_app;"
    );

    const migration = await readFile(
      new URL("../../migrations/20261224_agent_orchestration_traces.sql", import.meta.url),
      "utf8",
    );
    await client.query(migration);

    const workspace = "10000000-0000-4000-8000-000000000001";
    const otherWorkspace = "10000000-0000-4000-8000-000000000002";
    const owner = "20000000-0000-4000-8000-000000000001";
    const otherOwner = "20000000-0000-4000-8000-000000000002";
    const supervisor = "30000000-0000-4000-8000-000000000001";
    const conversation = "40000000-0000-4000-8000-000000000001";
    const runId = "50000000-0000-4000-8000-000000000001";

    await client.query(
      "INSERT INTO public.agents(workspace_id,id) VALUES($1,$2),($3,$4)",
      [workspace, supervisor, otherWorkspace, "30000000-0000-4000-8000-000000000002"],
    );
    await client.query(
      "INSERT INTO public.conversations(workspace_id,id) VALUES($1,$2)",
      [workspace, conversation],
    );
    await client.query(
      "INSERT INTO public.workspace_members(workspace_id,user_id,status,role) VALUES($1,$2,'active','owner'),($3,$4,'active','owner')",
      [workspace, owner, otherWorkspace, otherOwner],
    );

    await client.query("SET ROLE aiw_app");
    await client.query(
      "SELECT set_config('app.workspace_id',$1,false),set_config('app.user_id',$2,false)",
      [workspace, owner],
    );
    const inserted = await client.query(
      "INSERT INTO public.agent_orchestration_runs " +
      "(id,workspace_id,supervisor_agent_id,conversation_id,inbound_message_id,message_hash,plan) " +
      "VALUES($1,$2,$3,$4,'message-1',$5,$6::jsonb) RETURNING id,status,results",
      [
        runId, workspace, supervisor, conversation, "a".repeat(64),
        JSON.stringify({ max_steps: 3, steps: [{ sequence: 1, intent: "sales" }] }),
      ],
    );
    assert.equal(inserted.rows[0]?.status, "running");
    assert.deepEqual(inserted.rows[0]?.results, []);

    const updated = await client.query(
      "UPDATE public.agent_orchestration_runs SET results=$2::jsonb,updated_at=now() WHERE id=$1 RETURNING status,results",
      [runId, JSON.stringify([{ sequence: 1, intent: "sales", status: "completed", duration_ms: 120 }])],
    );
    assert.equal(updated.rows[0]?.status, "running");
    assert.equal(updated.rows[0]?.results.length, 1);

    const visibleInWorkspace = await client.query(
      "SELECT id FROM public.agent_orchestration_runs WHERE id=$1",
      [runId],
    );
    assert.equal(visibleInWorkspace.rowCount, 1);
    await client.query(
      "SELECT set_config('app.workspace_id',$1,false),set_config('app.user_id',$2,false)",
      [otherWorkspace, otherOwner],
    );
    const hiddenFromOtherTenant = await client.query(
      "SELECT id FROM public.agent_orchestration_runs WHERE id=$1",
      [runId],
    );
    assert.equal(hiddenFromOtherTenant.rowCount, 0);

    await client.query(
      "SELECT set_config('app.workspace_id',$1,false),set_config('app.user_id',$2,false)",
      [workspace, owner],
    );
    await client.query(
      "UPDATE public.agent_orchestration_runs SET status='partial',completed_at=now(),updated_at=now() WHERE id=$1",
      [runId],
    );
    await assert.rejects(
      () => client.query("UPDATE public.agent_orchestration_runs SET results='[]'::jsonb WHERE id=$1", [runId]),
      /Terminal orchestration runs are immutable/,
    );
    await assert.rejects(
      () => client.query("DELETE FROM public.agent_orchestration_runs WHERE id=$1", [runId]),
      (error) => error.code === "42501",
    );
    await client.query("RESET ROLE");

    const grants = await client.query(
      "SELECT has_table_privilege('aiw_app','public.agent_orchestration_runs','SELECT') AS can_select," +
      "has_table_privilege('aiw_app','public.agent_orchestration_runs','INSERT') AS can_insert," +
      "has_table_privilege('aiw_app','public.agent_orchestration_runs','UPDATE') AS can_update," +
      "has_table_privilege('aiw_app','public.agent_orchestration_runs','DELETE') AS can_delete",
    );
    assert.deepEqual(grants.rows[0], {
      can_select: true,
      can_insert: true,
      can_update: true,
      can_delete: false,
    });
  } finally {
    await client.query("RESET ROLE").catch(() => undefined);
    await client.query("DROP SCHEMA public CASCADE; CREATE SCHEMA public; GRANT ALL ON SCHEMA public TO postgres; GRANT USAGE ON SCHEMA public TO PUBLIC;").catch(() => undefined);
    client.release();
    await pool.end();
  }
});
