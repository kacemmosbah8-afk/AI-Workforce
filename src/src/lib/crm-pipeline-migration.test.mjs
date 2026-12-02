import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { Pool } from "pg";

const databaseUrl = process.env.MIGRATION_TEST_DATABASE_URL;

test("CRM pipeline migration backfills leads and constrains stage values", { skip: !databaseUrl }, async () => {
  const pool = new Pool({ connectionString: databaseUrl, max: 2, connectionTimeoutMillis: 5000 });
  const client = await pool.connect();
  try {
    await client.query("DROP SCHEMA public CASCADE; CREATE SCHEMA public; GRANT ALL ON SCHEMA public TO postgres; GRANT USAGE ON SCHEMA public TO PUBLIC;");
    await client.query(`
      CREATE TABLE public.contacts (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        workspace_id uuid NOT NULL,
        name text NOT NULL,
        updated_at timestamptz NOT NULL DEFAULT now()
      );
    `);
    const workspace = "10000000-0000-4000-8000-000000000001";
    await client.query("INSERT INTO public.contacts(workspace_id,name) VALUES($1,'Existing customer')", [workspace]);
    const migration = await readFile(new URL("../../migrations/20261218_crm_pipeline.sql", import.meta.url), "utf8");
    await client.query(migration);

    const existing = await client.query("SELECT lifecycle_stage,assigned_user_id FROM public.contacts WHERE workspace_id=$1", [workspace]);
    assert.deepEqual(existing.rows[0], { lifecycle_stage: "lead", assigned_user_id: null });

    await client.query("INSERT INTO public.contacts(workspace_id,name,lifecycle_stage) VALUES($1,'Qualified customer','qualified')", [workspace]);
    await assert.rejects(
      () => client.query("INSERT INTO public.contacts(workspace_id,name,lifecycle_stage) VALUES($1,'Invalid stage','won')", [workspace]),
      (error) => error.code === "23514",
    );
    const indexes = await client.query(`
      SELECT indexname FROM pg_indexes
       WHERE schemaname='public' AND tablename='contacts'
         AND indexname IN ('idx_contacts_workspace_stage_updated','idx_contacts_workspace_assignee')
    `);
    assert.equal(indexes.rows.length, 2);
  } finally {
    client.release();
    await pool.end();
  }
});
