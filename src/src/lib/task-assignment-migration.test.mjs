import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { Pool } from "pg";

const databaseUrl = process.env.MIGRATION_TEST_DATABASE_URL;

test("task assignees must be workspace members and are cleared when membership is removed", { skip: !databaseUrl }, async () => {
  const pool = new Pool({ connectionString: databaseUrl, max: 2, connectionTimeoutMillis: 5000 });
  const client = await pool.connect();
  try {
    await client.query("DROP SCHEMA public CASCADE; CREATE SCHEMA public; GRANT ALL ON SCHEMA public TO postgres; GRANT USAGE ON SCHEMA public TO PUBLIC;");
    await client.query(`
      CREATE TABLE public.workspace_members(
        workspace_id uuid NOT NULL,user_id uuid NOT NULL,role text NOT NULL,status text NOT NULL,
        UNIQUE(workspace_id,user_id)
      );
      CREATE TABLE public.business_tasks(
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),workspace_id uuid NOT NULL,
        title text NOT NULL,status text NOT NULL DEFAULT 'open',created_at timestamptz NOT NULL DEFAULT now()
      );
    `);
    const migration = await readFile(new URL("../../migrations/20261222_task_assignment.sql", import.meta.url), "utf8");
    await client.query(migration);
    const workspaceA = "10000000-0000-4000-8000-000000000001";
    const workspaceB = "20000000-0000-4000-8000-000000000001";
    const userA = "30000000-0000-4000-8000-000000000001";
    const userB = "40000000-0000-4000-8000-000000000001";
    await client.query(
      "INSERT INTO public.workspace_members(workspace_id,user_id,role,status) VALUES($1,$2,'owner','active'),($3,$4,'owner','active')",
      [workspaceA,userA,workspaceB,userB],
    );
    const valid = await client.query(
      "INSERT INTO public.business_tasks(workspace_id,title,assigned_user_id) VALUES($1,'Valid task',$2) RETURNING assigned_user_id",
      [workspaceA,userA],
    );
    assert.equal(valid.rows[0].assigned_user_id,userA);
    await assert.rejects(
      () => client.query("INSERT INTO public.business_tasks(workspace_id,title,assigned_user_id) VALUES($1,'Cross workspace task',$2)", [workspaceA,userB]),
      (error) => error.code === "23503",
    );
    await client.query("DELETE FROM public.workspace_members WHERE workspace_id=$1 AND user_id=$2", [workspaceA,userA]);
    const task = await client.query("SELECT assigned_user_id FROM public.business_tasks WHERE title='Valid task'");
    assert.equal(task.rows[0].assigned_user_id,null);
  } finally {
    client.release();
    await pool.end();
  }
});
