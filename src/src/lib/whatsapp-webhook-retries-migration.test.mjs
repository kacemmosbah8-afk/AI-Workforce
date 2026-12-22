import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { Pool } from "pg";

const databaseUrl = process.env.MIGRATION_TEST_DATABASE_URL;

test("WhatsApp webhook completion migration fences expired worker tokens", async () => {
  const migration = await readFile(new URL("../../migrations/20261232_whatsapp_webhook_lease_fencing.sql", import.meta.url), "utf8");
  assert.ok(migration.includes("processing_token=p_processing_token"));
  assert.ok(migration.includes("processing_started_at > clock_timestamp()-interval '5 minutes'"));
  assert.ok(migration.includes("processing_token=gen_random_uuid()"));
});

test("WhatsApp webhook retry migrations enforce bounded retries, lease recovery and account reconciliation", {
  skip: !databaseUrl,
}, async () => {
  const pool = new Pool({ connectionString: databaseUrl, max: 4, connectionTimeoutMillis: 5000 });
  const client = await pool.connect();
  try {
    await client.query("DROP SCHEMA public CASCADE; CREATE SCHEMA public; GRANT ALL ON SCHEMA public TO postgres; GRANT USAGE ON SCHEMA public TO PUBLIC;");
    await client.query("CREATE EXTENSION IF NOT EXISTS pgcrypto;");
    await client.query(`DO $$ BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='aiw_app') THEN
        EXECUTE 'CREATE ROLE aiw_app NOLOGIN';
      END IF;
    END $$;`);

    await client.query(`
      CREATE TABLE public.workspaces(
        id uuid PRIMARY KEY,
        owner_user_id uuid NOT NULL
      );
      CREATE TABLE public.webhook_events(
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        provider text NOT NULL,
        event_type text NOT NULL,
        workspace_id uuid REFERENCES public.workspaces(id) ON DELETE CASCADE,
        external_event_id text NOT NULL,
        payload jsonb NOT NULL DEFAULT '{}'::jsonb,
        status text NOT NULL DEFAULT 'received',
        received_at timestamptz NOT NULL DEFAULT now(),
        processed_at timestamptz
      );
      ALTER TABLE public.webhook_events
        ADD CONSTRAINT webhook_events_status_check
        CHECK(status IN ('received','processing','processed','failed','ignored'));
      CREATE TABLE public.channel_accounts(
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        workspace_id uuid NOT NULL REFERENCES public.workspaces(id),
        channel text NOT NULL,
        status text NOT NULL,
        credential_metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
        updated_at timestamptz NOT NULL DEFAULT now()
      );
      CREATE TABLE public.integrations(
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        workspace_id uuid NOT NULL REFERENCES public.workspaces(id),
        provider text NOT NULL,
        status text NOT NULL,
        config jsonb NOT NULL DEFAULT '{}'::jsonb,
        updated_at timestamptz NOT NULL DEFAULT now()
      );
    `);

    await client.query("INSERT INTO public.workspaces(id,owner_user_id) VALUES($1,$2)", [
      "10000000-0000-4000-8000-000000000001",
      "11000000-0000-4000-8000-000000000001",
    ]);

    const retryMigration = await readFile(new URL("../../migrations/20261203_webhook_event_retries.sql", import.meta.url), "utf8");
    await client.query(retryMigration);
    const workerMigration = await readFile(new URL("../../migrations/20261205_whatsapp_webhook_retry_worker.sql", import.meta.url), "utf8");
    await client.query(workerMigration);
    const leaseMigration = await readFile(new URL("../../migrations/20261232_whatsapp_webhook_lease_fencing.sql", import.meta.url), "utf8");
    await client.query(leaseMigration);

    const workspaceId = "10000000-0000-4000-8000-000000000001";
    const insertEvent = async (externalId, status = "received", attemptCount = 0, startedAt = null) => {
      const result = await client.query(
        `INSERT INTO public.webhook_events
          (provider,event_type,workspace_id,external_event_id,payload,status,attempt_count,processing_started_at)
         VALUES('whatsapp','message',$1,$2,'{"messages":[]}'::jsonb,$3,$4,$5)
         RETURNING id`,
        [workspaceId, externalId, status, attemptCount, startedAt],
      );
      return result.rows[0].id;
    };

    const retryId = await insertEvent("wamid-retry");
    let claimed = await client.query("SELECT * FROM public.claim_whatsapp_webhook_events(5,NULL)");
    assert.equal(claimed.rows.length, 1);
    assert.equal(claimed.rows[0].event_id, retryId);
    assert.equal(claimed.rows[0].attempt_count, 1);
    const firstToken = claimed.rows[0].processing_token;
    assert.ok(firstToken);

    const failed = await client.query(
      "SELECT public.finish_whatsapp_webhook_event($1,$2,'failed','temporary provider/database failure') AS finished",
      [retryId, firstToken],
    );
    assert.equal(failed.rows[0].finished, true);
    let state = await client.query("SELECT status,attempt_count,next_attempt_at,last_error FROM public.webhook_events WHERE id=$1", [retryId]);
    assert.equal(state.rows[0].status, "failed");
    assert.equal(state.rows[0].attempt_count, 1);
    assert.ok(new Date(state.rows[0].next_attempt_at).getTime() > Date.now());
    assert.equal(state.rows[0].last_error, "temporary provider/database failure");

    await client.query("UPDATE public.webhook_events SET next_attempt_at=now() WHERE id=$1", [retryId]);
    claimed = await client.query("SELECT * FROM public.claim_whatsapp_webhook_events(5,$1)", ["wamid-retry"]);
    assert.equal(claimed.rows.length, 1);
    assert.equal(claimed.rows[0].attempt_count, 2);
    const secondToken = claimed.rows[0].processing_token;
    assert.notEqual(secondToken, firstToken);
    const processed = await client.query(
      "SELECT public.finish_whatsapp_webhook_event($1,$2,'processed',NULL) AS finished",
      [retryId, secondToken],
    );
    assert.equal(processed.rows[0].finished, true);
    state = await client.query("SELECT status,processed_at,processing_started_at,last_error FROM public.webhook_events WHERE id=$1", [retryId]);
    assert.equal(state.rows[0].status, "processed");
    assert.ok(state.rows[0].processed_at);
    assert.equal(state.rows[0].processing_started_at, null);
    assert.equal(state.rows[0].last_error, null);

    const staleId = await insertEvent("wamid-stale-worker");
    const staleClaim = await client.query("SELECT * FROM public.claim_whatsapp_webhook_events(1,$1)", ["wamid-stale-worker"]);
    const staleToken = staleClaim.rows[0].processing_token;
    await client.query("UPDATE public.webhook_events SET processing_started_at=now()-interval '6 minutes' WHERE id=$1", [staleId]);
    const expiredFinish = await client.query(
      "SELECT public.finish_whatsapp_webhook_event($1,$2,'processed',NULL) AS finished",
      [staleId, staleToken],
    );
    assert.equal(expiredFinish.rows[0].finished, false, "an expired worker cannot finish even before another claim");
    await client.query("SELECT * FROM public.claim_whatsapp_webhook_events(1,$1)", ["wamid-stale-worker"]);
    await client.query("UPDATE public.webhook_events SET next_attempt_at=now() WHERE id=$1", [staleId]);
    const reclaimed = await client.query("SELECT * FROM public.claim_whatsapp_webhook_events(1,$1)", ["wamid-stale-worker"]);
    const newToken = reclaimed.rows[0].processing_token;
    assert.notEqual(newToken, staleToken);
    const staleWorkerFinish = await client.query(
      "SELECT public.finish_whatsapp_webhook_event($1,$2,'processed',NULL) AS finished",
      [staleId, staleToken],
    );
    assert.equal(staleWorkerFinish.rows[0].finished, false, "the old token cannot finish after reclaim");
    const newWorkerFinish = await client.query(
      "SELECT public.finish_whatsapp_webhook_event($1,$2,'processed',NULL) AS finished",
      [staleId, newToken],
    );
    assert.equal(newWorkerFinish.rows[0].finished, true);

    const deadLetterId = await insertEvent("wamid-final-attempt", "received", 4);
    const finalClaim = await client.query("SELECT * FROM public.claim_whatsapp_webhook_events(1,$1)", ["wamid-final-attempt"]);
    assert.equal(finalClaim.rows[0].attempt_count, 5);
    const exhausted = await client.query(
      "SELECT public.finish_whatsapp_webhook_event($1,$2,'failed','last attempt failed') AS finished",
      [deadLetterId, finalClaim.rows[0].processing_token],
    );
    assert.equal(exhausted.rows[0].finished, true);
    state = await client.query("SELECT status FROM public.webhook_events WHERE id=$1", [deadLetterId]);
    assert.equal(state.rows[0].status, "dead_letter");

    const abandonedId = await insertEvent("wamid-abandoned", "processing", 2, new Date(Date.now() - 6 * 60_000));
    claimed = await client.query("SELECT * FROM public.claim_whatsapp_webhook_events(5,NULL)");
    assert.equal(claimed.rows.some((row) => row.event_id === abandonedId), false);
    state = await client.query("SELECT status,attempt_count,last_error,next_attempt_at FROM public.webhook_events WHERE id=$1", [abandonedId]);
    assert.equal(state.rows[0].status, "failed");
    assert.equal(state.rows[0].attempt_count, 2);
    assert.equal(state.rows[0].last_error, "Processing lease expired");
    assert.ok(new Date(state.rows[0].next_attempt_at).getTime() > Date.now());

    await client.query(
      `INSERT INTO public.channel_accounts(workspace_id,channel,status,credential_metadata)
       VALUES($1,'whatsapp','connected','{"waba_id":"waba-test-1"}'::jsonb)`,
      [workspaceId],
    );
    await client.query(
      `INSERT INTO public.integrations(workspace_id,provider,status,config)
       VALUES($1,'whatsapp','connected','{"waba_id":"waba-test-1"}'::jsonb)`,
      [workspaceId],
    );
    const reconciled = await client.query(
      "SELECT public.apply_whatsapp_account_status($1,'disconnected','ACCOUNT_DELETED','owner removed access') AS changed",
      ["waba-test-1"],
    );
    assert.equal(reconciled.rows[0].changed, 1);
    const account = await client.query(
      "SELECT status,credential_metadata->>'last_account_event' AS event FROM public.channel_accounts WHERE credential_metadata->>'waba_id'=$1",
      ["waba-test-1"],
    );
    assert.equal(account.rows[0].status, "disconnected");
    assert.equal(account.rows[0].event, "ACCOUNT_DELETED");
    const integration = await client.query(
      "SELECT status,config->>'last_account_event' AS event FROM public.integrations WHERE config->>'waba_id'=$1",
      ["waba-test-1"],
    );
    assert.equal(integration.rows[0].status, "disconnected");
    assert.equal(integration.rows[0].event, "ACCOUNT_DELETED");

    const invalid = await client.query(
      "SELECT public.apply_whatsapp_account_status($1,'connected','NOT_A_PROVIDER_EVENT',NULL) AS changed",
      ["waba-test-1"],
    );
    assert.equal(invalid.rows[0].changed, 0);
    await assert.rejects(
      () => client.query("UPDATE public.webhook_events SET status='unknown' WHERE id=$1", [retryId]),
      (error) => error.code === "23514",
    );
  } finally {
    client.release();
    await pool.end();
  }
});
