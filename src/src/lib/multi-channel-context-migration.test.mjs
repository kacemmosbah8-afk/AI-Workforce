import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { Pool } from "pg";

const databaseUrl = process.env.MIGRATION_TEST_DATABASE_URL;

test("Instagram and email webhook resolvers return only enabled tenant-owned channel assignments", {
  skip: !databaseUrl,
}, async () => {
  const pool = new Pool({ connectionString: databaseUrl, max: 1, connectionTimeoutMillis: 5000 });
  const client = await pool.connect();
  try {
    await client.query("DROP SCHEMA public CASCADE; CREATE SCHEMA public; GRANT ALL ON SCHEMA public TO postgres; GRANT USAGE ON SCHEMA public TO PUBLIC;");
    await client.query("DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='aiw_app') THEN CREATE ROLE aiw_app NOLOGIN; END IF; END $$;");
    await client.query(
      `CREATE TABLE public.workspaces(id uuid PRIMARY KEY,owner_user_id uuid NOT NULL,deleted_at timestamptz);
       CREATE TABLE public.agents(workspace_id uuid NOT NULL,id uuid NOT NULL,status text NOT NULL,deleted_at timestamptz,PRIMARY KEY(workspace_id,id));
       CREATE TABLE public.channel_accounts(workspace_id uuid NOT NULL,id uuid NOT NULL,channel text NOT NULL,external_account_id text NOT NULL,status text NOT NULL,PRIMARY KEY(workspace_id,id));
       CREATE TABLE public.agent_channels(workspace_id uuid NOT NULL,agent_id uuid NOT NULL,channel_account_id uuid NOT NULL,is_enabled boolean NOT NULL,PRIMARY KEY(workspace_id,agent_id,channel_account_id));`
    );
    const instagramMigration = await readFile(new URL("../../migrations/20261227_instagram_channel_context.sql", import.meta.url), "utf8");
    const emailMigration = await readFile(new URL("../../migrations/20261228_email_channel_context.sql", import.meta.url), "utf8");
    await client.query(instagramMigration);
    await client.query(emailMigration);

    const workspace = "10000000-0000-4000-8000-000000000001";
    const owner = "20000000-0000-4000-8000-000000000001";
    const agent = "30000000-0000-4000-8000-000000000001";
    const instagramAccount = "40000000-0000-4000-8000-000000000001";
    const emailAccount = "40000000-0000-4000-8000-000000000002";
    await client.query("INSERT INTO public.workspaces(id,owner_user_id) VALUES($1,$2)", [workspace,owner]);
    await client.query("INSERT INTO public.agents(workspace_id,id,status) VALUES($1,$2,'active')", [workspace,agent]);
    await client.query(
      "INSERT INTO public.channel_accounts(workspace_id,id,channel,external_account_id,status) VALUES($1,$2,'instagram','ig-account-1','connected'),($1,$3,'email','support@example.com','connected')",
      [workspace,instagramAccount,emailAccount],
    );
    await client.query(
      "INSERT INTO public.agent_channels(workspace_id,agent_id,channel_account_id,is_enabled) VALUES($1,$2,$3,true),($1,$2,$4,true)",
      [workspace,agent,instagramAccount,emailAccount],
    );
    const instagram = await client.query("SELECT * FROM public.get_instagram_channel_context($1)", ["ig-account-1"]);
    const email = await client.query("SELECT * FROM public.get_email_channel_context($1)", ["SUPPORT@example.com"]);
    assert.equal(instagram.rows[0]?.workspace_id,workspace);
    assert.equal(instagram.rows[0]?.agent_id,agent);
    assert.equal(instagram.rows[0]?.owner_user_id,owner);
    assert.equal(email.rows[0]?.workspace_id,workspace);
    assert.equal(email.rows[0]?.channel_account_id,emailAccount);
    assert.equal(email.rows[0]?.agent_id,agent);

    await client.query("UPDATE public.agent_channels SET is_enabled=false WHERE channel_account_id=$1", [instagramAccount]);
    const disabled = await client.query("SELECT * FROM public.get_instagram_channel_context($1)", ["ig-account-1"]);
    assert.equal(disabled.rowCount,0);
  } finally {
    client.release();
    await pool.end();
  }
});
