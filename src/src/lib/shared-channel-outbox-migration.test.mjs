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
       CREATE TABLE public.messages(workspace_id uuid NOT NULL,id uuid NOT NULL,conversation_id uuid NOT NULL,direction text NOT NULL,sender_type text NOT NULL,content text NOT NULL,status text NOT NULL,external_message_id text,metadata jsonb NOT NULL DEFAULT '{}'::jsonb,created_at timestamptz NOT NULL DEFAULT now(),PRIMARY KEY(workspace_id,id));
       CREATE TABLE public.whatsapp_outbox(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),workspace_id uuid NOT NULL,message_id uuid NOT NULL,status text NOT NULL,attempt_count integer NOT NULL DEFAULT 0,next_attempt_at timestamptz NOT NULL DEFAULT now(),processing_started_at timestamptz,provider_message_id text,last_error_code text,created_at timestamptz NOT NULL DEFAULT now(),updated_at timestamptz NOT NULL DEFAULT now());
       CREATE TABLE public.handoffs(workspace_id uuid NOT NULL,conversation_id uuid NOT NULL,reason text NOT NULL,status text NOT NULL);
       GRANT USAGE ON SCHEMA public TO aiw_app;`
    );
    const migration = await readFile(new URL("../../migrations/20261226_shared_channel_outbox.sql", import.meta.url), "utf8");
    await client.query(migration);
    const fencingMigration = await readFile(new URL("../../migrations/20270108_whatsapp_outbox_lease_fencing.sql", import.meta.url), "utf8");
    await client.query(fencingMigration);
    const reconciliationMigration = await readFile(new URL("../../migrations/20270109_whatsapp_delivery_status_reconciliation.sql", import.meta.url), "utf8");
    await client.query(reconciliationMigration);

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

    await client.query("UPDATE public.messages SET external_message_id='wamid.monotonic-1' WHERE id=$1", [humanMessage]);
    for (const [status,timestamp] of [["sent",100],["delivered",101],["read",102]]) {
      const applied = await client.query(
        "SELECT public.apply_whatsapp_delivery_status($1,$2,'[]'::jsonb,$3) AS applied",
        ["wamid.monotonic-1",status,timestamp],
      );
      assert.equal(applied.rows[0].applied,true);
    }
    // Older sent and a later failed callback cannot downgrade a confirmed read.
    await client.query(
      "SELECT public.apply_whatsapp_delivery_status($1,'sent','[]'::jsonb,99)",
      ["wamid.monotonic-1"],
    );
    await client.query(
      "SELECT public.apply_whatsapp_delivery_status($1,'failed','[]'::jsonb,103)",
      ["wamid.monotonic-1"],
    );
    const readState = await client.query(
      "SELECT status,metadata->>'delivery_state' AS delivery_state,metadata->>'provider_status_timestamp' AS provider_timestamp FROM public.messages WHERE id=$1",
      [humanMessage],
    );
    assert.equal(readState.rows[0].status,"read");
    assert.equal(readState.rows[0].delivery_state,"read");
    assert.equal(readState.rows[0].provider_timestamp,"102");

    // A later delivered callback is stronger evidence than an earlier failure.
    await client.query("UPDATE public.messages SET external_message_id='wamid.recovered-1',status='failed',metadata=jsonb_build_object('delivery_state','failed') WHERE id=$1", [agentMessage]);
    await client.query(
      "SELECT public.apply_whatsapp_delivery_status($1,'failed','[]'::jsonb,200)",
      ["wamid.recovered-1"],
    );
    await client.query(
      "SELECT public.apply_whatsapp_delivery_status($1,'delivered','[]'::jsonb,201)",
      ["wamid.recovered-1"],
    );
    const recovered = await client.query(
      "SELECT status,metadata->>'delivery_state' AS delivery_state FROM public.messages WHERE id=$1",
      [agentMessage],
    );
    assert.equal(recovered.rows[0].status,"delivered");
    assert.equal(recovered.rows[0].delivery_state,"delivered");

    const failedThenDeliveredMessage = "40000000-0000-4000-8000-000000000003";
    await client.query(
      `INSERT INTO public.messages(workspace_id,id,conversation_id,direction,sender_type,content,status,external_message_id,metadata)
       VALUES($1,$2,$3,'outbound','agent','failed then recovered','sent','wamid.failure-recovery','{}')`,
      [workspace,failedThenDeliveredMessage,conversation],
    );
    await client.query(
      "INSERT INTO public.whatsapp_outbox(workspace_id,message_id,status,provider_message_id) VALUES($1,$2,'sent','wamid.failure-recovery')",
      [workspace,failedThenDeliveredMessage],
    );
    await client.query("SELECT public.apply_whatsapp_delivery_status($1,'failed','[]'::jsonb,300)", ["wamid.failure-recovery"]);
    const definiteFailure = await client.query("SELECT status FROM public.messages WHERE id=$1", [failedThenDeliveredMessage]);
    assert.equal(definiteFailure.rows[0].status,"failed","a provider failure after sent must be recorded");
    await client.query("SELECT public.apply_whatsapp_delivery_status($1,'delivered','[]'::jsonb,301)", ["wamid.failure-recovery"]);
    const recoveredFailure = await client.query("SELECT status FROM public.messages WHERE id=$1", [failedThenDeliveredMessage]);
    assert.equal(recoveredFailure.rows[0].status,"delivered","a later delivered callback must repair an earlier failure");

    const unmatched = await client.query(
      "SELECT public.apply_whatsapp_delivery_status($1,'delivered','[]'::jsonb,300) AS applied",
      ["wamid.not-found"],
    );
    assert.equal(unmatched.rows[0].applied,false,"an unmatched provider ID must not mutate any message");

    // Meta echoes biz_opaque_callback_data even when the HTTP response's wamid
    // was lost before it could be committed locally.
    const callbackMessage = "40000000-0000-4000-8000-000000000004";
    await client.query(
      `INSERT INTO public.messages(workspace_id,id,conversation_id,direction,sender_type,content,status,metadata)
       VALUES($1,$2,$3,'outbound','human','callback recovery','failed',jsonb_build_object('delivery_state','unknown'))`,
      [workspace,callbackMessage,conversation],
    );
    await client.query(
      "INSERT INTO public.whatsapp_outbox(workspace_id,message_id,status) VALUES($1,$2,'unknown')",
      [workspace,callbackMessage],
    );
    const callbackRecovery = await client.query(
      "SELECT public.apply_whatsapp_delivery_status($1,'delivered','[]'::jsonb,400,$2) AS applied",
      ["wamid.response-lost",callbackMessage],
    );
    assert.equal(callbackRecovery.rows[0].applied,true);
    const callbackRecovered = await client.query(
      `SELECT m.status,m.external_message_id,o.provider_message_id
         FROM public.messages m JOIN public.whatsapp_outbox o
           ON o.workspace_id=m.workspace_id AND o.message_id=m.id
        WHERE m.id=$1`,
      [callbackMessage],
    );
    assert.equal(callbackRecovered.rows[0].status,"delivered");
    assert.equal(callbackRecovered.rows[0].external_message_id,"wamid.response-lost","callback correlation restores the provider ID on the message row");
    assert.equal(callbackRecovered.rows[0].provider_message_id,"wamid.response-lost");
  } finally {
    client.release();
    await pool.end();
  }
});
