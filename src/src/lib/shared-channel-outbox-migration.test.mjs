import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { Pool } from "pg";

const databaseUrl = process.env.MIGRATION_TEST_DATABASE_URL;

test("shared channel outbox delivers human replies during handoff and cancels AI replies", {
  skip: !databaseUrl,
}, async () => {
  const pool = new Pool({ connectionString: databaseUrl, max: 1, connectionTimeoutMillis: 5000 });
  const client = await pool.connect();
  try {
    await client.query("DROP SCHEMA public CASCADE; CREATE SCHEMA public; GRANT ALL ON SCHEMA public TO postgres; GRANT USAGE ON SCHEMA public TO PUBLIC;");
    await client.query("DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='aiw_app') THEN CREATE ROLE aiw_app NOLOGIN; END IF; END $$;");
    await client.query(
      `CREATE TABLE public.workspaces(id uuid PRIMARY KEY,owner_user_id uuid NOT NULL);
       CREATE TABLE public.conversations(workspace_id uuid NOT NULL,id uuid NOT NULL,status text NOT NULL,updated_at timestamptz NOT NULL DEFAULT now(),PRIMARY KEY(workspace_id,id));
       CREATE TABLE public.messages(workspace_id uuid NOT NULL,id uuid NOT NULL,conversation_id uuid NOT NULL,direction text NOT NULL,sender_type text NOT NULL,content text NOT NULL,status text NOT NULL,metadata jsonb NOT NULL DEFAULT '{}'::jsonb,PRIMARY KEY(workspace_id,id));
       CREATE TABLE public.whatsapp_outbox(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),workspace_id uuid NOT NULL,message_id uuid NOT NULL,status text NOT NULL,attempt_count integer NOT NULL DEFAULT 0,next_attempt_at timestamptz NOT NULL DEFAULT now(),processing_started_at timestamptz,provider_message_id text,last_error_code text,created_at timestamptz NOT NULL DEFAULT now(),updated_at timestamptz NOT NULL DEFAULT now());
       CREATE TABLE public.handoffs(workspace_id uuid NOT NULL,conversation_id uuid NOT NULL,reason text NOT NULL,status text NOT NULL);
       GRANT USAGE ON SCHEMA public TO aiw_app;`
    );
    const migration = await readFile(new URL("../../migrations/20261226_shared_channel_outbox.sql", import.meta.url), "utf8");
    await client.query(migration);
    const fencingMigration = await readFile(new URL("../../migrations/20270108_whatsapp_outbox_lease_fencing.sql", import.meta.url), "utf8");
    await client.query(fencingMigration);

    const workspace = "10000000-0000-4000-8000-000000000001";
    const owner = "20000000-0000-4000-8000-000000000001";
    const conversation = "30000000-0000-4000-8000-000000000001";
    const agentMessage = "40000000-0000-4000-8000-000000000001";
    const humanMessage = "40000000-0000-4000-8000-000000000002";
    await client.query("INSERT INTO public.workspaces(id,owner_user_id) VALUES($1,$2)", [workspace,owner]);
    await client.query("INSERT INTO public.conversations(workspace_id,id,status) VALUES($1,$2,'handed_off')", [workspace,conversation]);
    await client.query(
      `INSERT INTO public.messages(workspace_id,id,conversation_id,direction,sender_type,content,status)
       VALUES($1,$2,$4,'outbound','agent','AI draft','queued'),($1,$3,$4,'outbound','human','Human reply','queued')`,
      [workspace,agentMessage,humanMessage,conversation],
    );
    await client.query(
      "INSERT INTO public.whatsapp_outbox(workspace_id,message_id,status) VALUES($1,$2,'queued'),($1,$3,'queued')",
      [workspace,agentMessage,humanMessage],
    );

    const claimed = await client.query("SELECT * FROM public.claim_whatsapp_outbox(10,NULL)");
    assert.equal(claimed.rowCount,1);
    assert.equal(claimed.rows[0].message_id,humanMessage);
    assert.match(claimed.rows[0].processing_token, /^[0-9a-f-]{36}$/i);
    const states = await client.query("SELECT message_id,status FROM public.whatsapp_outbox ORDER BY message_id");
    assert.equal(states.rows.find((row)=>row.message_id===agentMessage)?.status,"cancelled");
    assert.equal(states.rows.find((row)=>row.message_id===humanMessage)?.status,"processing");

    const token = claimed.rows[0].processing_token;
    await client.query(
      "UPDATE public.whatsapp_outbox SET processing_started_at=clock_timestamp()-interval '6 minutes' WHERE message_id=$1",
      [humanMessage],
    );
    await client.query("SELECT * FROM public.claim_whatsapp_outbox(10,NULL)");
    const expired = await client.query(
      "SELECT o.status,o.processing_token,m.status AS message_status,m.metadata FROM public.whatsapp_outbox o JOIN public.messages m ON m.workspace_id=o.workspace_id AND m.id=o.message_id WHERE o.message_id=$1",
      [humanMessage],
    );
    assert.equal(expired.rows[0].status,"unknown");
    assert.equal(expired.rows[0].processing_token,null);
    assert.equal(expired.rows[0].message_status,"failed");
    assert.equal(expired.rows[0].metadata.delivery_state,"unknown");
    const staleCommit = await client.query(
      "UPDATE public.whatsapp_outbox SET status='sent' WHERE message_id=$1 AND status='processing' AND processing_token=$2 AND processing_started_at>=clock_timestamp()-interval '5 minutes'",
      [humanMessage,token],
    );
    assert.equal(staleCommit.rowCount,0,"an expired worker token must not commit a late success");
  } finally {
    client.release();
    await pool.end();
  }
});
