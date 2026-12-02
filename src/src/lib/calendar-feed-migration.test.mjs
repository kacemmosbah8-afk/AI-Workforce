import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { Pool } from "pg";

const databaseUrl = process.env.MIGRATION_TEST_DATABASE_URL;

test("calendar feed tokens are workspace-scoped, revocable and resolve only for active members", { skip: !databaseUrl }, async () => {
  const pool = new Pool({ connectionString: databaseUrl, max: 2, connectionTimeoutMillis: 5000 });
  const client = await pool.connect();
  try {
    await client.query("DROP SCHEMA public CASCADE; CREATE SCHEMA public; GRANT ALL ON SCHEMA public TO postgres; GRANT USAGE ON SCHEMA public TO PUBLIC;");
    await client.query("DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='aiw_app') THEN EXECUTE 'CREATE ROLE aiw_app NOLOGIN'; END IF; END $$;");
    await client.query(`
      CREATE TABLE public.workspaces(id uuid PRIMARY KEY);
      CREATE TABLE public.profiles(id uuid PRIMARY KEY);
      CREATE TABLE public.workspace_members(
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),workspace_id uuid NOT NULL,user_id uuid NOT NULL,
        role text NOT NULL,status text NOT NULL,UNIQUE(workspace_id,user_id)
      );
    `);
    const workspace = "10000000-0000-4000-8000-000000000001";
    const outsiderWorkspace = "20000000-0000-4000-8000-000000000001";
    const user = "30000000-0000-4000-8000-000000000001";
    const outsider = "40000000-0000-4000-8000-000000000001";
    const member = "50000000-0000-4000-8000-000000000001";
    await client.query("INSERT INTO public.workspaces(id) VALUES($1),($2)", [workspace,outsiderWorkspace]);
    await client.query("INSERT INTO public.profiles(id) VALUES($1),($2),($3)", [user,outsider,member]);
    await client.query("INSERT INTO public.workspace_members(workspace_id,user_id,role,status) VALUES($1,$2,'owner','active'),($3,$4,'owner','active'),($1,$5,'member','active')", [workspace,user,outsiderWorkspace,outsider,member]);
    const migration = await readFile(new URL("../../migrations/20261220_calendar_feed_tokens.sql", import.meta.url), "utf8");
    await client.query(migration);
    await client.query("GRANT SELECT ON public.workspace_members TO aiw_app");

    const tokenHash = "a".repeat(64);
    await client.query("SET ROLE aiw_app");
    await client.query("SELECT set_config('app.workspace_id',$1,false),set_config('app.user_id',$2,false)", [workspace,user]);
    await client.query(
      "INSERT INTO public.calendar_feed_tokens(workspace_id,created_by,token_hash) VALUES($1,$2,$3)",
      [workspace,user,tokenHash],
    );
    const visible = await client.query("SELECT token_hash FROM public.calendar_feed_tokens");
    assert.equal(visible.rows.length,1);
    const resolved = await client.query("SELECT * FROM public.resolve_calendar_feed_token($1)", [tokenHash]);
    assert.deepEqual(resolved.rows[0], { workspace_id: workspace, created_by: user });
    await assert.rejects(
      () => client.query("DELETE FROM public.calendar_feed_tokens WHERE token_hash=$1", [tokenHash]),
      (error) => error.code === "42501",
    );
    await client.query("SELECT set_config('app.user_id',$1,false)", [member]);
    const memberVisible = await client.query("SELECT token_hash FROM public.calendar_feed_tokens");
    assert.equal(memberVisible.rows.length,0);
    await assert.rejects(
      () => client.query("INSERT INTO public.calendar_feed_tokens(workspace_id,created_by,token_hash) VALUES($1,$2,$3)", [workspace,member,"b".repeat(64)]),
      (error) => error.code === "42501",
    );
    await assert.rejects(
      () => client.query("UPDATE public.calendar_feed_tokens SET revoked_at=now() WHERE token_hash=$1", [tokenHash]),
      (error) => error.code === "42501",
    );
    await client.query("RESET ROLE");
    await client.query("UPDATE public.calendar_feed_tokens SET revoked_at=now() WHERE token_hash=$1", [tokenHash]);
    const revoked = await client.query("SELECT * FROM public.resolve_calendar_feed_token($1)", [tokenHash]);
    assert.equal(revoked.rows.length,0);
    await client.query("UPDATE public.workspace_members SET status='suspended' WHERE workspace_id=$1 AND user_id=$2", [workspace,user]);
    await client.query("UPDATE public.calendar_feed_tokens SET revoked_at=NULL WHERE token_hash=$1", [tokenHash]);
    const inactive = await client.query("SELECT * FROM public.resolve_calendar_feed_token($1)", [tokenHash]);
    assert.equal(inactive.rows.length,0);
  } finally {
    await client.query("RESET ROLE").catch(() => undefined);
    client.release();
    await pool.end();
  }
});
