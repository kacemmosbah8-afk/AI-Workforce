import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { Pool } from "pg";

const databaseUrl = process.env.MIGRATION_TEST_DATABASE_URL;

test("approval migration enforces tenant scope, owner decisions, immutability and one-time consumption", {
  skip: !databaseUrl,
}, async () => {
  const pool = new Pool({ connectionString: databaseUrl, max: 1, connectionTimeoutMillis: 2000 });
  let client;
  let lastError;
  for (let attempt = 0; attempt < 20 && !client; attempt += 1) {
    try { client = await pool.connect(); }
    catch (error) {
      lastError = error;
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }
  }
  if (!client) {
    await pool.end();
    throw lastError || new Error("PostgreSQL test service did not become available.");
  }
  try {
    await client.query(`
      CREATE ROLE aiw_app NOLOGIN;
      GRANT USAGE ON SCHEMA public TO aiw_app;
      CREATE TABLE public.profiles (id uuid PRIMARY KEY);
      CREATE TABLE public.agents (
        workspace_id uuid NOT NULL,
        id uuid NOT NULL,
        PRIMARY KEY (workspace_id, id)
      );
      CREATE TABLE public.workspace_members (
        workspace_id uuid NOT NULL,
        user_id uuid NOT NULL,
        status text NOT NULL,
        role text NOT NULL,
        PRIMARY KEY (workspace_id, user_id)
      );
      GRANT SELECT ON public.workspace_members TO aiw_app;
    `);

    const migration = await readFile(
      new URL("../../migrations/20261201_agent_tool_approvals.sql", import.meta.url),
      "utf8",
    );
    await client.query(migration);

    const workspace = "10000000-0000-4000-8000-000000000001";
    const otherWorkspace = "10000000-0000-4000-8000-000000000002";
    const agent = "20000000-0000-4000-8000-000000000001";
    const owner = "30000000-0000-4000-8000-000000000001";
    const member = "30000000-0000-4000-8000-000000000002";
    const approval = "40000000-0000-4000-8000-000000000001";
    const secondApproval = "40000000-0000-4000-8000-000000000002";
    const requestKey = "migration-test-approval-001";
    const input = { title: "Prepare a customer proposal" };
    const inputHash = "a".repeat(64);

    await client.query(
      "INSERT INTO public.profiles(id) VALUES ($1),($2)",
      [owner, member],
    );
    await client.query(
      "INSERT INTO public.agents(workspace_id,id) VALUES ($1,$2)",
      [workspace, agent],
    );
    await client.query(
      "INSERT INTO public.workspace_members(workspace_id,user_id,status,role) VALUES ($1,$2,'active','owner'),($1,$3,'active','member')",
      [workspace, owner, member],
    );

    await client.query("SET ROLE aiw_app");
    await client.query(
      "SELECT set_config('app.workspace_id',$1,false), set_config('app.user_id',$2,false)",
      [workspace, owner],
    );
    await client.query(
      `INSERT INTO public.agent_tool_approvals
        (id,workspace_id,agent_id,tool_key,input_hash,input_payload,request_key,requested_by,expires_at)
       VALUES ($1,$2,$3,'tasks.create',$4,$5::jsonb,$6,$7,now()+interval '15 minutes')`,
      [approval, workspace, agent, inputHash, JSON.stringify(input), requestKey, owner],
    );

    const decision = await client.query(
      "SELECT id,status FROM public.decide_agent_tool_approval($1,$2,$3,'approve')",
      [approval, workspace, agent],
    );
    assert.equal(decision.rows[0]?.status, "approved");

    const firstConsume = await client.query(
      "SELECT public.consume_agent_tool_approval($1,$2,$3,'tasks.create',$4) AS consumed",
      [approval, workspace, agent, inputHash],
    );
    assert.equal(firstConsume.rows[0]?.consumed, true);

    const replay = await client.query(
      "SELECT public.consume_agent_tool_approval($1,$2,$3,'tasks.create',$4) AS consumed",
      [approval, workspace, agent, inputHash],
    );
    assert.equal(replay.rows[0]?.consumed, false);

    await client.query(
      `INSERT INTO public.agent_tool_approvals
        (id,workspace_id,agent_id,tool_key,input_hash,input_payload,request_key,requested_by,expires_at)
       VALUES ($1,$2,$3,'tasks.create',$4,$5::jsonb,$6,$7,now()+interval '15 minutes')`,
      [secondApproval, workspace, agent, inputHash, JSON.stringify(input), "migration-test-approval-002", owner],
    );

    await client.query(
      "SELECT set_config('app.user_id',$1,false)",
      [member],
    );
    const forbiddenDecision = await client.query(
      "SELECT id FROM public.decide_agent_tool_approval($1,$2,$3,'approve')",
      [secondApproval, workspace, agent],
    );
    assert.equal(forbiddenDecision.rowCount, 0);

    const wrongActorConsume = await client.query(
      "SELECT public.consume_agent_tool_approval($1,$2,$3,'tasks.create',$4) AS consumed",
      [approval, workspace, agent, inputHash],
    );
    assert.equal(wrongActorConsume.rows[0]?.consumed, false);

    await client.query(
      "SELECT set_config('app.workspace_id',$1,false)",
      [otherWorkspace],
    );
    const crossTenantRead = await client.query(
      "SELECT id FROM public.agent_tool_approvals WHERE id=$1",
      [approval],
    );
    assert.equal(crossTenantRead.rowCount, 0);
    await client.query("RESET ROLE");

    await assert.rejects(
      client.query(
        "UPDATE public.agent_tool_approvals SET input_payload='{\"title\":\"tampered\"}'::jsonb WHERE id=$1",
        [approval],
      ),
      /immutable/,
    );

    const grants = await client.query(`
      SELECT
        has_table_privilege('aiw_app','public.agent_tool_approvals','SELECT') AS can_select,
        has_table_privilege('aiw_app','public.agent_tool_approvals','INSERT') AS can_insert,
        has_table_privilege('aiw_app','public.agent_tool_approvals','UPDATE') AS can_update,
        has_table_privilege('aiw_app','public.agent_tool_approvals','DELETE') AS can_delete
    `);
    assert.deepEqual(grants.rows[0], {
      can_select: true,
      can_insert: true,
      can_update: false,
      can_delete: false,
    });
  } finally {
    client.release();
    await pool.end();
  }
});
