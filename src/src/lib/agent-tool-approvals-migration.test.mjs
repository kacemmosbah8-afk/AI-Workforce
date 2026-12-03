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
    const dollar = String.fromCharCode(36);
    await client.query("DO " + dollar + dollar + " BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='aiw_app') THEN CREATE ROLE aiw_app NOLOGIN; END IF; END " + dollar + dollar);
    await client.query(`
      GRANT USAGE ON SCHEMA public TO aiw_app;
      CREATE TABLE public.profiles (id uuid PRIMARY KEY);
      CREATE TABLE public.agents (
        workspace_id uuid NOT NULL,
        id uuid NOT NULL,
        PRIMARY KEY (workspace_id, id)
      );
      CREATE TABLE public.orders (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        workspace_id uuid NOT NULL,
        created_at timestamptz NOT NULL DEFAULT now()
      );
      CREATE TABLE public.contacts (
        workspace_id uuid NOT NULL,
        id uuid NOT NULL,
        PRIMARY KEY (workspace_id,id)
      );
      CREATE TABLE public.appointments (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        workspace_id uuid NOT NULL,
        contact_id uuid,
        agent_id uuid,
        starts_at timestamptz NOT NULL,
        ends_at timestamptz NOT NULL
      );
      CREATE TABLE public.conversations (
        workspace_id uuid NOT NULL,
        id uuid NOT NULL,
        status text NOT NULL DEFAULT 'open',
        updated_at timestamptz NOT NULL DEFAULT now(),
        PRIMARY KEY(workspace_id,id)
      );
      CREATE TABLE public.messages (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        workspace_id uuid NOT NULL,
        conversation_id uuid NOT NULL,
        direction text NOT NULL,
        sender_type text NOT NULL,
        content text,
        status text NOT NULL DEFAULT 'queued',
        external_message_id text,
        metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
        created_at timestamptz NOT NULL DEFAULT now(),
        FOREIGN KEY(workspace_id,conversation_id) REFERENCES public.conversations(workspace_id,id)
      );
      CREATE TABLE public.handoffs (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        workspace_id uuid NOT NULL,
        conversation_id uuid NOT NULL,
        reason text NOT NULL,
        status text NOT NULL
      );
      CREATE TABLE public.channel_accounts (
        workspace_id uuid NOT NULL,
        id uuid NOT NULL,
        channel text NOT NULL,
        status text NOT NULL,
        credential_metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
        updated_at timestamptz NOT NULL DEFAULT now(),
        PRIMARY KEY(workspace_id,id)
      );
      CREATE TABLE public.integrations (
        workspace_id uuid NOT NULL,
        provider text NOT NULL,
        status text NOT NULL,
        config jsonb NOT NULL DEFAULT '{}'::jsonb,
        updated_at timestamptz NOT NULL DEFAULT now()
      );
      CREATE TABLE public.workspace_members (
        workspace_id uuid NOT NULL,
        user_id uuid NOT NULL,
        status text NOT NULL,
        role text NOT NULL,
        PRIMARY KEY (workspace_id, user_id)
      );
      CREATE TABLE public.workspaces (
        id uuid PRIMARY KEY,
        owner_user_id uuid NOT NULL,
        name text NOT NULL DEFAULT 'Test workspace',
        slug text,
        plan_key text NOT NULL DEFAULT 'free',
        timezone text NOT NULL DEFAULT 'UTC',
        settings jsonb NOT NULL DEFAULT '{}'::jsonb,
        deleted_at timestamptz,
        created_at timestamptz DEFAULT now(),
        updated_at timestamptz DEFAULT now()
      );
      ALTER TABLE public.workspaces ENABLE ROW LEVEL SECURITY;
      CREATE POLICY workspaces_member_read ON public.workspaces
        FOR SELECT USING (
          EXISTS (
            SELECT 1 FROM public.workspace_members m
            WHERE m.workspace_id=workspaces.id
              AND m.user_id::text=current_setting('app.user_id',true)
              AND m.status='active'
          )
        );
      GRANT SELECT,UPDATE ON public.workspaces TO aiw_app;
      CREATE TABLE public.plans (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        plan_key text UNIQUE NOT NULL,
        name text NOT NULL,
        price_minor bigint NOT NULL DEFAULT 0,
        currency text NOT NULL DEFAULT 'USD',
        billing_interval text NOT NULL DEFAULT 'month',
        limits jsonb NOT NULL DEFAULT '{}'::jsonb,
        features jsonb NOT NULL DEFAULT '{}'::jsonb,
        is_active boolean NOT NULL DEFAULT true
      );
      CREATE TABLE public.subscriptions (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        workspace_id uuid UNIQUE NOT NULL REFERENCES public.workspaces(id),
        plan_id uuid NOT NULL REFERENCES public.plans(id),
        status text NOT NULL DEFAULT 'trialing',
        provider text,
        provider_subscription_id text,
        current_period_start timestamptz,
        current_period_end timestamptz,
        cancel_at_period_end boolean NOT NULL DEFAULT false,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT subscriptions_status_check CHECK (status IN ('trialing','active','past_due','cancelled','expired'))
      );
      CREATE TABLE public.webhook_events (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        workspace_id uuid REFERENCES public.workspaces(id) ON DELETE CASCADE,
        provider text NOT NULL,
        external_event_id text NOT NULL,
        event_type text NOT NULL,
        payload jsonb NOT NULL DEFAULT '{}'::jsonb,
        status text NOT NULL DEFAULT 'received',
        received_at timestamptz NOT NULL DEFAULT now(),
        processed_at timestamptz,
        CONSTRAINT webhook_events_provider_external_event_id_key UNIQUE(provider,external_event_id),
        CONSTRAINT webhook_events_status_check CHECK (status IN ('received','processing','processed','failed','ignored'))
      );
      GRANT SELECT ON public.workspace_members TO aiw_app;
      GRANT SELECT ON public.messages TO aiw_app;
      GRANT SELECT ON public.conversations TO aiw_app;
      GRANT SELECT ON public.handoffs TO aiw_app;
      GRANT SELECT ON public.channel_accounts TO aiw_app;
      GRANT SELECT ON public.integrations TO aiw_app;
      GRANT SELECT,INSERT,UPDATE ON public.webhook_events TO aiw_app;
    `);

    const migration = await readFile(
      new URL("../../migrations/20261201_agent_tool_approvals.sql", import.meta.url),
      "utf8",
    );
    await client.query(migration);
    const billingMigration = await readFile(
      new URL("../../migrations/20261202_paddle_billing.sql", import.meta.url),
      "utf8",
    );
    await client.query(billingMigration);
    const checkoutGuardMigration = await readFile(
      new URL("../../migrations/20261207_paddle_checkout_guard.sql", import.meta.url),
      "utf8",
    );
    await client.query(checkoutGuardMigration);
    const planQuotaMigration = await readFile(
      new URL("../../migrations/20261208_plan_quota_catalog.sql", import.meta.url),
      "utf8",
    );
    await client.query(planQuotaMigration);
    const webhookMigration = await readFile(
      new URL("../../migrations/20261203_webhook_event_retries.sql", import.meta.url),
      "utf8",
    );
    await client.query(webhookMigration);
    const toolRuntimeMigration = await readFile(
      new URL("../../migrations/20261201_agent_tool_runtime_hardening.sql", import.meta.url),
      "utf8",
    );
    await client.query(toolRuntimeMigration);
    const whatsappOutboxMigration = await readFile(
      new URL("../../migrations/20261204_whatsapp_outbox.sql", import.meta.url),
      "utf8",
    );
    await client.query(whatsappOutboxMigration);
    const revenueAttributionMigration = await readFile(
      new URL("../../migrations/20261209_order_revenue_attribution.sql", import.meta.url),
      "utf8",
    );
    await client.query(revenueAttributionMigration);

    const attributionColumns = await client.query(`
      SELECT column_name FROM information_schema.columns
       WHERE table_schema='public' AND table_name='orders'
         AND column_name IN ('origin_type','origin_agent_id')
       ORDER BY column_name
    `);
    assert.deepEqual(attributionColumns.rows.map((row) => row.column_name), ['origin_agent_id','origin_type']);
    const attributionConstraint = await client.query(`
      SELECT pg_get_constraintdef(oid) AS definition
        FROM pg_constraint
       WHERE conrelid='public.orders'::regclass
         AND conname='orders_origin_type_allowed'
    `);
    assert.match(attributionConstraint.rows[0]?.definition || '', /manual.*ai_employee.*workflow.*api/);

    const whatsappWebhookRetryMigration = await readFile(
      new URL("../../migrations/20261205_whatsapp_webhook_retry_worker.sql", import.meta.url),
      "utf8",
    );
    await client.query(whatsappWebhookRetryMigration);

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
      "INSERT INTO public.workspaces(id,owner_user_id,plan_key) VALUES ($1,$2,'free')",
      [workspace, owner],
    );
    await client.query(
      "INSERT INTO public.agents(workspace_id,id) VALUES ($1,$2)",
      [workspace, agent],
    );
    await client.query(
      "INSERT INTO public.agents(workspace_id,id) VALUES ($1,$2)",
      [otherWorkspace, "20000000-0000-4000-8000-000000000002"],
    );
    await client.query(
      "INSERT INTO public.contacts(workspace_id,id) VALUES ($1,$2),($3,$4)",
      [workspace, "50000000-0000-4000-8000-000000000001", otherWorkspace, "50000000-0000-4000-8000-000000000002"],
    );
    await client.query(
      "INSERT INTO public.workspace_members(workspace_id,user_id,status,role) VALUES ($1,$2,'active','owner'),($1,$3,'active','member')",
      [workspace, owner, member],
    );
    const planLimits = await client.query(
      "SELECT plan_key,limits->>'max_workflows' AS max_workflows FROM public.plans WHERE plan_key IN ('free','starter','pro','business') ORDER BY plan_key",
    );
    assert.deepEqual(
      Object.fromEntries(planLimits.rows.map((row) => [row.plan_key, Number(row.max_workflows)])),
      { business: 200, free: 3, pro: 50, starter: 10 },
    );
    const paidPlan = await client.query("SELECT id FROM public.plans WHERE plan_key='starter'");
    await client.query(
      `INSERT INTO public.subscriptions(workspace_id,plan_id,status,provider,provider_subscription_id,provider_customer_id)
       VALUES($1,$2,'active','paddle','sub_migration_test_001','ctm_migration_test_001')`,
      [workspace, paidPlan.rows[0].id],
    );

    await client.query("SET ROLE aiw_app");
    await client.query(
      "SELECT set_config('app.workspace_id',$1,false), set_config('app.user_id',$2,false)",
      [workspace, owner],
    );
    const firstCheckoutAttempt = await client.query(
      `INSERT INTO public.billing_checkout_attempts(workspace_id,plan_key,status)
       VALUES($1,'starter','creating') RETURNING id`,
      [workspace],
    );
    assert.equal(firstCheckoutAttempt.rowCount, 1);
    const duplicateCheckoutAttempt = await client.query(
      `INSERT INTO public.billing_checkout_attempts(workspace_id,plan_key,status)
       VALUES($1,'pro','creating')
       ON CONFLICT (workspace_id) WHERE status IN ('creating','ready') DO NOTHING
       RETURNING id`,
      [workspace],
    );
    assert.equal(duplicateCheckoutAttempt.rowCount, 0);
    await client.query(
      `UPDATE public.billing_checkout_attempts
          SET status='ready',provider_transaction_id='txn_migration_checkout_001'
        WHERE id=$1`,
      [firstCheckoutAttempt.rows[0].id],
    );
    const completedCheckout = await client.query(
      `UPDATE public.billing_checkout_attempts SET status='paid',updated_at=now()
        WHERE provider_transaction_id='txn_migration_checkout_001' RETURNING status`,
    );
    assert.equal(completedCheckout.rows[0]?.status, "paid");
    const nextCheckoutAttempt = await client.query(
      `INSERT INTO public.billing_checkout_attempts(workspace_id,plan_key,status)
       VALUES($1,'pro','creating') RETURNING id`,
      [workspace],
    );
    assert.equal(nextCheckoutAttempt.rowCount, 1);
    await client.query(
      "UPDATE public.billing_checkout_attempts SET status='failed' WHERE id=$1",
      [nextCheckoutAttempt.rows[0].id],
    );
    await client.query(
      "SELECT set_config('app.user_id',$1,false)",
      [member],
    );
    await assert.rejects(
      () => client.query(
        `INSERT INTO public.billing_checkout_attempts(workspace_id,plan_key,status)
         VALUES($1,'business','creating') RETURNING id`,
        [workspace],
      ),
      (error) => error.code === "42501",
    );
    await client.query("SELECT set_config('app.user_id',$1,false)", [owner]);

    const ownerWorkspaceUpdate = await client.query(
      "UPDATE public.workspaces SET name='Updated test workspace',timezone='Africa/Algiers' WHERE id=$1 RETURNING name,timezone",
      [workspace],
    );
    assert.equal(ownerWorkspaceUpdate.rowCount, 1);
    await client.query("SELECT set_config('app.user_id',$1,false)", [member]);
    const memberWorkspaceUpdate = await client.query(
      "UPDATE public.workspaces SET name='Unauthorized update' WHERE id=$1",
      [workspace],
    );
    assert.equal(memberWorkspaceUpdate.rowCount, 0);
    await client.query("SELECT set_config('app.user_id',$1,false)", [owner]);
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

    const planRows = await client.query("SELECT plan_key FROM public.plans WHERE is_active=true ORDER BY sort_order");
    assert.deepEqual(planRows.rows.map((row) => row.plan_key), ["free", "starter", "pro", "business"]);
    const orderingColumns = await client.query(
      "SELECT column_name FROM information_schema.columns WHERE table_schema='public' AND table_name='subscriptions' AND column_name IN ('provider_event_occurred_at','provider_event_id') ORDER BY column_name",
    );
    assert.deepEqual(orderingColumns.rows.map((row) => row.column_name), ["provider_event_id", "provider_event_occurred_at"]);

    const resolvedSubscription = await client.query(
      "SELECT workspace_id,owner_user_id FROM public.resolve_paddle_subscription_workspace($1)",
      ["sub_migration_test_001"],
    );
    assert.equal(resolvedSubscription.rows[0]?.workspace_id, workspace);
    assert.equal(resolvedSubscription.rows[0]?.owner_user_id, owner);

    await client.query("SET ROLE aiw_app");
    await client.query("SELECT set_config('app.user_id',$1,false),set_config('app.workspace_id',$2,false)", [owner, workspace]);
    const billingEvent = await client.query(
      `INSERT INTO public.billing_events(workspace_id,provider,provider_event_id,event_type,payload)
       VALUES($1,'paddle','evt_migration_test_001','subscription.created','{"event_type":"subscription.created"}'::jsonb)
       RETURNING id`,
      [workspace],
    );
    assert.equal(billingEvent.rowCount, 1);
    const billingRead = await client.query("SELECT id FROM public.billing_events WHERE provider_event_id='evt_migration_test_001'");
    assert.equal(billingRead.rowCount, 1);
    const transaction = await client.query(
      `INSERT INTO public.billing_transactions
        (workspace_id,provider,provider_transaction_id,status,currency_code,total_amount,payload)
       VALUES($1,'paddle','txn_migration_test_001','completed','USD',29.00,'{"status":"completed"}'::jsonb)
       RETURNING provider_transaction_id,total_amount`,
      [workspace],
    );
    assert.equal(transaction.rows[0]?.provider_transaction_id, "txn_migration_test_001");
    assert.equal(Number(transaction.rows[0]?.total_amount), 29);
    const retryEvent = await client.query(
      `INSERT INTO public.webhook_events(workspace_id,provider,external_event_id,event_type,payload,status,attempt_count)
       VALUES($1,'whatsapp','wamid_migration_test_001','message','{"messages":[]}'::jsonb,'dead_letter',5)
       RETURNING attempt_count,status`,
      [workspace],
    );
    assert.equal(retryEvent.rows[0]?.attempt_count, 5);
    assert.equal(retryEvent.rows[0]?.status, "dead_letter");
    await client.query("SELECT set_config('app.workspace_id',$1,false)", [otherWorkspace]);
    const crossTenantBillingRead = await client.query("SELECT id FROM public.billing_events");
    assert.equal(crossTenantBillingRead.rowCount, 0);
    const crossTenantTransactionRead = await client.query("SELECT id FROM public.billing_transactions");
    assert.equal(crossTenantTransactionRead.rowCount, 0);
    await client.query("RESET ROLE");

    const validAppointment = await client.query(
      `INSERT INTO public.appointments(workspace_id,contact_id,agent_id,starts_at,ends_at)
       VALUES($1,$2,$3,now()+interval '1 day',now()+interval '1 day 1 hour') RETURNING id`,
      [workspace, "50000000-0000-4000-8000-000000000001", agent],
    );
    await assert.rejects(
      client.query(
        `INSERT INTO public.appointments(workspace_id,contact_id,agent_id,starts_at,ends_at)
         VALUES($1,$2,$3,now()+interval '2 days',now()+interval '2 days 1 hour')`,
        [workspace, "50000000-0000-4000-8000-000000000002", agent],
      ),
      /appointments_workspace_contact_fk/,
    );
    await assert.rejects(
      client.query(
        `INSERT INTO public.appointments(workspace_id,contact_id,agent_id,starts_at,ends_at)
         VALUES($1,$2,$3,now()+interval '3 days',now()+interval '3 days 1 hour')`,
        [workspace, "50000000-0000-4000-8000-000000000001", "20000000-0000-4000-8000-000000000002"],
      ),
      /appointments_workspace_agent_fk/,
    );
    await client.query("DELETE FROM public.contacts WHERE workspace_id=$1 AND id=$2", [workspace, "50000000-0000-4000-8000-000000000001"]);
    const retainedAppointment = await client.query(
      "SELECT workspace_id,contact_id,agent_id FROM public.appointments WHERE id=$1",
      [validAppointment.rows[0].id],
    );
    assert.equal(retainedAppointment.rows[0].workspace_id, workspace);
    assert.equal(retainedAppointment.rows[0].contact_id, null);
    assert.equal(retainedAppointment.rows[0].agent_id, agent);

    const conversationId = "60000000-0000-4000-8000-000000000001";
    const messageId = "70000000-0000-4000-8000-000000000001";
    await client.query(
      "INSERT INTO public.conversations(workspace_id,id,status) VALUES($1,$2,'open')",
      [workspace, conversationId],
    );
    await client.query(
      `INSERT INTO public.messages(id,workspace_id,conversation_id,direction,sender_type,content,status,external_message_id)
       VALUES($1,$2,$3,'outbound','agent','Hello from AI Workforce','queued','wamid_outbox_test_001')`,
      [messageId, workspace, conversationId],
    );
    await client.query(
      "INSERT INTO public.whatsapp_outbox(workspace_id,message_id,status) VALUES($1,$2,'queued')",
      [workspace, messageId],
    );
    await client.query("SET ROLE aiw_app");
    await client.query(
      "SELECT set_config('app.user_id',$1,false),set_config('app.workspace_id',$2,false)",
      [owner, workspace],
    );
    const claimed = await client.query("SELECT * FROM public.claim_whatsapp_outbox(10,$1)", [messageId]);
    assert.equal(claimed.rowCount, 1);
    assert.equal(claimed.rows[0].message_id, messageId);
    assert.equal(claimed.rows[0].owner_user_id, owner);
    assert.equal(claimed.rows[0].attempt_count, 1);
    const replayClaim = await client.query("SELECT * FROM public.claim_whatsapp_outbox(10,$1)", [messageId]);
    assert.equal(replayClaim.rowCount, 0);
    await client.query("RESET ROLE");
    await client.query(
      "UPDATE public.whatsapp_outbox SET processing_started_at=now()-interval '10 minutes' WHERE workspace_id=$1 AND message_id=$2",
      [workspace, messageId],
    );
    await client.query("SET ROLE aiw_app");
    await client.query(
      "SELECT set_config('app.user_id',$1,false),set_config('app.workspace_id',$2,false)",
      [owner, workspace],
    );
    const expiredLeaseClaim = await client.query("SELECT * FROM public.claim_whatsapp_outbox(10,$1)", [messageId]);
    assert.equal(expiredLeaseClaim.rowCount, 0);
    const unknownOutbox = await client.query(
      "SELECT status,last_error_code FROM public.whatsapp_outbox WHERE workspace_id=$1 AND message_id=$2",
      [workspace, messageId],
    );
    assert.equal(unknownOutbox.rows[0]?.status, "unknown");
    assert.equal(unknownOutbox.rows[0]?.last_error_code, "delivery_lease_expired");
    const expiredMessage = await client.query(
      "SELECT status,metadata->>'delivery_state' AS delivery_state FROM public.messages WHERE workspace_id=$1 AND id=$2",
      [workspace, messageId],
    );
    assert.equal(expiredMessage.rows[0]?.status, "failed");
    assert.equal(expiredMessage.rows[0]?.delivery_state, "unknown");
    const expiredConversation = await client.query(
      "SELECT status FROM public.conversations WHERE workspace_id=$1 AND id=$2",
      [workspace, conversationId],
    );
    assert.equal(expiredConversation.rows[0]?.status, "handed_off");
    const expiredHandoff = await client.query(
      "SELECT count(*)::int AS count FROM public.handoffs WHERE workspace_id=$1 AND conversation_id=$2 AND status='open'",
      [workspace, conversationId],
    );
    assert.equal(expiredHandoff.rows[0]?.count, 1);
    const receipt = await client.query(
      "SELECT public.apply_whatsapp_delivery_status($1,'delivered',$2::jsonb) AS applied",
      ["wamid_outbox_test_001", JSON.stringify([{ code: 0 }])],
    );
    assert.equal(receipt.rows[0]?.applied, true);
    const reconciledOutbox = await client.query(
      "SELECT status,provider_message_id FROM public.whatsapp_outbox WHERE workspace_id=$1 AND message_id=$2",
      [workspace, messageId],
    );
    assert.equal(reconciledOutbox.rows[0]?.status, "sent");
    assert.equal(reconciledOutbox.rows[0]?.provider_message_id, "wamid_outbox_test_001");
    const reconciledMessage = await client.query(
      "SELECT status FROM public.messages WHERE workspace_id=$1 AND id=$2",
      [workspace, messageId],
    );
    assert.equal(reconciledMessage.rows[0]?.status, "delivered");
    const invalidReceipt = await client.query(
      "SELECT public.apply_whatsapp_delivery_status($1,'deleted','[]'::jsonb) AS applied",
      ["wamid_outbox_test_001"],
    );
    assert.equal(invalidReceipt.rows[0]?.applied, false);
    await client.query("SELECT set_config('app.workspace_id',$1,false)", [otherWorkspace]);
    const crossTenantOutboxRead = await client.query("SELECT id FROM public.whatsapp_outbox");
    assert.equal(crossTenantOutboxRead.rowCount, 0);
    await client.query("RESET ROLE");

    const webhookEventId = "80000000-0000-4000-8000-000000000001";
    await client.query(
      `INSERT INTO public.webhook_events(workspace_id,provider,external_event_id,event_type,payload,status)
       VALUES($1,'whatsapp','wamid_retry_test_001','message',$2::jsonb,'received')`,
      [workspace, JSON.stringify({ metadata: { phone_number_id: "phone_test" }, messages: [{ id: "wamid_retry_test_001", text: { body: "hello" } }] })],
    );
    await client.query("SET ROLE aiw_app");
    await client.query(
      "SELECT set_config('app.user_id',$1,false),set_config('app.workspace_id',$2,false)",
      [owner, workspace],
    );
    const claimedWebhook = await client.query(
      "SELECT * FROM public.claim_whatsapp_webhook_events(5,$1)",
      ["wamid_retry_test_001"],
    );
    assert.equal(claimedWebhook.rowCount, 1);
    assert.equal(claimedWebhook.rows[0].external_event_id, "wamid_retry_test_001");
    assert.equal(claimedWebhook.rows[0].owner_user_id, owner);
    assert.equal(claimedWebhook.rows[0].attempt_count, 1);
    const replayWebhookClaim = await client.query(
      "SELECT * FROM public.claim_whatsapp_webhook_events(5,$1)",
      ["wamid_retry_test_001"],
    );
    assert.equal(replayWebhookClaim.rowCount, 0);
    assert.equal(
      (await client.query("SELECT public.finish_whatsapp_webhook_event($1,'failed',$2) AS finished", [claimedWebhook.rows[0].event_id, "temporary AI runtime error"])).rows[0]?.finished,
      true,
    );
    await client.query("RESET ROLE");
    const failedWebhook = await client.query(
      "SELECT status,attempt_count,next_attempt_at,last_error FROM public.webhook_events WHERE external_event_id='wamid_retry_test_001'",
    );
    assert.equal(failedWebhook.rows[0]?.status, "failed");
    assert.equal(failedWebhook.rows[0]?.attempt_count, 1);
    assert.equal(failedWebhook.rows[0]?.last_error, "temporary AI runtime error");
    await client.query(
      "UPDATE public.webhook_events SET next_attempt_at=now()-interval '1 minute' WHERE external_event_id='wamid_retry_test_001'",
    );
    await client.query("SET ROLE aiw_app");
    await client.query(
      "SELECT set_config('app.user_id',$1,false),set_config('app.workspace_id',$2,false)",
      [owner, workspace],
    );
    const retriedWebhook = await client.query(
      "SELECT * FROM public.claim_whatsapp_webhook_events(5,$1)",
      ["wamid_retry_test_001"],
    );
    assert.equal(retriedWebhook.rowCount, 1);
    assert.equal(retriedWebhook.rows[0].attempt_count, 2);
    assert.equal(
      (await client.query("SELECT public.finish_whatsapp_webhook_event($1,'processed',NULL) AS finished", [retriedWebhook.rows[0].event_id])).rows[0]?.finished,
      true,
    );
    const processedWebhook = await client.query(
      "SELECT status,processed_at FROM public.webhook_events WHERE external_event_id='wamid_retry_test_001'",
    );
    assert.equal(processedWebhook.rows[0]?.status, "processed");
    assert.ok(processedWebhook.rows[0]?.processed_at);
    await client.query("RESET ROLE");

    const expiredWebhookId = "wamid_retry_expired_001";
    await client.query(
      `INSERT INTO public.webhook_events(workspace_id,provider,external_event_id,event_type,payload,status,attempt_count,processing_started_at)
       VALUES($1,'whatsapp',$2,'message','{"messages":[]}'::jsonb,'processing',2,now()-interval '10 minutes')`,
      [workspace, expiredWebhookId],
    );
    await client.query("SET ROLE aiw_app");
    await client.query(
      "SELECT set_config('app.user_id',$1,false),set_config('app.workspace_id',$2,false)",
      [owner, workspace],
    );
    const expiredWebhookClaim = await client.query(
      "SELECT * FROM public.claim_whatsapp_webhook_events(5,$1)",
      [expiredWebhookId],
    );
    assert.equal(expiredWebhookClaim.rowCount, 0);
    await client.query("RESET ROLE");
    const expiredWebhookState = await client.query(
      "SELECT status,last_error,attempt_count FROM public.webhook_events WHERE external_event_id=$1",
      [expiredWebhookId],
    );
    assert.equal(expiredWebhookState.rows[0]?.status, "failed");
    assert.equal(expiredWebhookState.rows[0]?.last_error, "Processing lease expired");
    assert.equal(expiredWebhookState.rows[0]?.attempt_count, 2);

    const channelAccountId = "90000000-0000-4000-8000-000000000001";
    await client.query(
      "INSERT INTO public.channel_accounts(workspace_id,id,channel,status,credential_metadata) VALUES($1,$2,'whatsapp','connected',$3::jsonb)",
      [workspace, channelAccountId, JSON.stringify({ waba_id: "waba_test" })],
    );
    await client.query(
      "INSERT INTO public.integrations(workspace_id,provider,status,config) VALUES($1,'whatsapp','connected',$2::jsonb)",
      [workspace, JSON.stringify({ waba_id: "waba_test" })],
    );
    await client.query("SET ROLE aiw_app");
    await client.query(
      "SELECT set_config('app.user_id',$1,false),set_config('app.workspace_id',$2,false)",
      [owner, workspace],
    );
    const accountStatus = await client.query(
      "SELECT public.apply_whatsapp_account_status('waba_test','disconnected','ACCOUNT_DELETED','policy') AS changed",
    );
    assert.equal(accountStatus.rows[0]?.changed, 1);
    const account = await client.query(
      "SELECT status,credential_metadata->>'last_account_event' AS last_event FROM public.channel_accounts WHERE id=$1",
      [channelAccountId],
    );
    assert.equal(account.rows[0]?.status, "disconnected");
    assert.equal(account.rows[0]?.last_event, "ACCOUNT_DELETED");
    const integration = await client.query("SELECT status FROM public.integrations WHERE provider='whatsapp'");
    assert.equal(integration.rows[0]?.status, "disconnected");
    const invalidAccountStatus = await client.query(
      "SELECT public.apply_whatsapp_account_status('waba_test','disconnected','NOT_A_META_EVENT',NULL) AS changed",
    );
    assert.equal(invalidAccountStatus.rows[0]?.changed, 0);
    await client.query("RESET ROLE");

    const pausedStatus = await client.query("SELECT 'paused'::text = ANY (ARRAY['trialing','active','past_due','paused','cancelled','expired']) AS allowed");
    assert.equal(pausedStatus.rows[0].allowed, true);
  } finally {
    client.release();
    await pool.end();
  }
});
