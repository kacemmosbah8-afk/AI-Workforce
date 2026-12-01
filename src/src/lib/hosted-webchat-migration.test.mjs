import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { Pool } from "pg";

const databaseUrl = process.env.MIGRATION_TEST_DATABASE_URL;

test("hosted live-chat migration enforces tenant ownership, origin config and opaque sessions", {
  skip: !databaseUrl,
}, async () => {
  const pool = new Pool({ connectionString: databaseUrl, max: 2, connectionTimeoutMillis: 5000 });
  const client = await pool.connect();
  try {
    await client.query("DROP SCHEMA public CASCADE; CREATE SCHEMA public; GRANT ALL ON SCHEMA public TO postgres; GRANT USAGE ON SCHEMA public TO PUBLIC;");
    await client.query(`DO $$ BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='aiw_app') THEN
        EXECUTE 'CREATE ROLE aiw_app NOLOGIN';
      END IF;
    END $$;`);
    await client.query(`
      CREATE TABLE public.workspaces(id uuid PRIMARY KEY, owner_user_id uuid);
      CREATE TABLE public.workspace_members(
        id uuid PRIMARY KEY, workspace_id uuid NOT NULL, user_id uuid NOT NULL,
        role text NOT NULL, status text NOT NULL
      );
      CREATE TABLE public.agents(
        id uuid PRIMARY KEY, workspace_id uuid NOT NULL,
        UNIQUE(workspace_id,id)
      );
      CREATE TABLE public.channel_accounts(
        id uuid PRIMARY KEY, workspace_id uuid NOT NULL,
        UNIQUE(workspace_id,id)
      );
      CREATE TABLE public.contacts(
        id uuid PRIMARY KEY, workspace_id uuid NOT NULL,
        UNIQUE(workspace_id,id)
      );
      CREATE TABLE public.conversations(
        id uuid PRIMARY KEY, workspace_id uuid NOT NULL,
        UNIQUE(workspace_id,id)
      );
    `);
    const migration = await readFile(new URL("../../migrations/20261213_hosted_webchat.sql", import.meta.url), "utf8");
    await client.query(migration);

    const workspace = "10000000-0000-4000-8000-000000000001";
    const otherWorkspace = "10000000-0000-4000-8000-000000000002";
    const agent = "20000000-0000-4000-8000-000000000001";
    const account = "30000000-0000-4000-8000-000000000001";
    await client.query("INSERT INTO public.workspaces(id) VALUES($1),($2)", [workspace, otherWorkspace]);
    await client.query("INSERT INTO public.agents(id,workspace_id) VALUES($1,$2)", [agent, workspace]);
    await client.query("INSERT INTO public.channel_accounts(id,workspace_id) VALUES($1,$2)", [account, workspace]);
    const config = await client.query(`
      INSERT INTO public.webchat_configs(workspace_id,channel_account_id,agent_id,public_key_hash,public_key_prefix,allowed_origins)
      VALUES($1,$2,$3,$4,$5,ARRAY['https://shop.example'])
      RETURNING id
    `, [workspace, account, agent, "a".repeat(64), "pubchat_123456"]);
    const contact = "40000000-0000-4000-8000-000000000001";
    const conversation = "50000000-0000-4000-8000-000000000001";
    await client.query("INSERT INTO public.contacts(id,workspace_id) VALUES($1,$2)", [contact, workspace]);
    await client.query("INSERT INTO public.conversations(id,workspace_id) VALUES($1,$2)", [conversation, workspace]);
    await client.query(`
      INSERT INTO public.webchat_sessions(workspace_id,config_id,conversation_id,contact_id,visitor_token_hash,origin)
      VALUES($1,$2,$3,$4,$5,'https://shop.example')
    `, [workspace, config.rows[0].id, conversation, contact, "b".repeat(64)]);
    await assert.rejects(
      () => client.query(`
        INSERT INTO public.webchat_sessions(workspace_id,config_id,conversation_id,contact_id,visitor_token_hash,origin)
        VALUES($1,$2,$3,$4,$5,'https://attacker.example')
      `, [otherWorkspace, config.rows[0].id, conversation, contact, "c".repeat(64)]),
      (error) => error.code === "23503",
    );
    await assert.rejects(
      () => client.query(`
        INSERT INTO public.webchat_configs(workspace_id,channel_account_id,agent_id,public_key_hash,public_key_prefix)
        VALUES($1,$2,$3,$4,$5)
      `, [workspace, account, agent, "d".repeat(64), "pubchat_abcdef"]),
      (error) => error.code === "23505",
    );
    const policies = await client.query(`
      SELECT tablename, rowsecurity, forcerowsecurity
      FROM pg_tables
      WHERE schemaname='public' AND tablename IN ('webchat_configs','webchat_sessions')
      ORDER BY tablename
    `);
    assert.deepEqual(policies.rows, [
      { tablename: "webchat_configs", rowsecurity: true, forcerowsecurity: true },
      { tablename: "webchat_sessions", rowsecurity: true, forcerowsecurity: true },
    ]);
    const privileges = await client.query(`
      SELECT has_table_privilege('aiw_app','public.webchat_configs','SELECT') AS config_read,
             has_table_privilege('aiw_app','public.webchat_sessions','INSERT') AS session_insert,
             has_table_privilege('aiw_app','public.webchat_sessions','DELETE') AS session_delete
    `);
    assert.deepEqual(privileges.rows[0], { config_read: true, session_insert: true, session_delete: false });
  } finally {
    client.release();
    await pool.end();
  }
});
