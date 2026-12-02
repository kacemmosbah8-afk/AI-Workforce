import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { Pool } from "pg";

const databaseUrl = process.env.MIGRATION_TEST_DATABASE_URL;

test("hosted Live Chat enforces tenant boundaries, rate limits, idempotency and public-function access", {
  skip: !databaseUrl,
}, async () => {
  const pool = new Pool({ connectionString: databaseUrl, max: 4, connectionTimeoutMillis: 5000 });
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
      CREATE TABLE public.profiles(id uuid PRIMARY KEY, full_name text, email text);
      CREATE TABLE public.workspace_members(
        id uuid PRIMARY KEY, workspace_id uuid NOT NULL, user_id uuid NOT NULL,
        role text NOT NULL, status text NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
      );
      CREATE TABLE public.agents(
        id uuid PRIMARY KEY, workspace_id uuid NOT NULL, status text NOT NULL DEFAULT 'active',
        deleted_at timestamptz, UNIQUE(workspace_id,id)
      );
      CREATE TABLE public.channel_accounts(
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(), workspace_id uuid NOT NULL, channel text NOT NULL,
        external_account_id text NOT NULL, display_name text, phone_number text,
        status text NOT NULL DEFAULT 'connected', credential_metadata jsonb NOT NULL DEFAULT '{}',
        connected_at timestamptz, created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        UNIQUE(workspace_id,id), UNIQUE(channel,external_account_id)
      );
      CREATE TABLE public.contacts(
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(), workspace_id uuid NOT NULL, channel text NOT NULL,
        external_contact_id text NOT NULL, name text, phone text, email text,
        metadata jsonb NOT NULL DEFAULT '{}', created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        UNIQUE(workspace_id,id), UNIQUE(workspace_id,channel,external_contact_id)
      );
      CREATE TABLE public.conversations(
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(), workspace_id uuid NOT NULL, agent_id uuid,
        contact_id uuid NOT NULL, channel_account_id uuid, status text NOT NULL DEFAULT 'open',
        assigned_user_id uuid, last_message_at timestamptz, metadata jsonb NOT NULL DEFAULT '{}',
        created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
        UNIQUE(workspace_id,id)
      );
      CREATE TABLE public.messages(
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(), workspace_id uuid NOT NULL,
        conversation_id uuid NOT NULL, direction text NOT NULL, sender_type text NOT NULL,
        content text, status text NOT NULL DEFAULT 'received', metadata jsonb NOT NULL DEFAULT '{}',
        created_at timestamptz NOT NULL DEFAULT now()
      );
    `);

    await client.query("GRANT SELECT ON public.workspace_members TO aiw_app");
    const first = await readFile(new URL("../../migrations/20261213_hosted_webchat.sql", import.meta.url), "utf8");
    await client.query(first);
    const second = await readFile(new URL("../../migrations/20261214_public_webchat_api.sql", import.meta.url), "utf8");
    await client.query(second);
    const third = await readFile(new URL("../../migrations/20261215_webchat_reply_queue.sql", import.meta.url), "utf8");
    await client.query(third);
    const fourth = await readFile(new URL("../../migrations/20261216_conversation_internal_notes.sql", import.meta.url), "utf8");
    await client.query(fourth);

    const workspace = "10000000-0000-4000-8000-000000000001";
    const otherWorkspace = "10000000-0000-4000-8000-000000000002";
    const owner = "11000000-0000-4000-8000-000000000001";
    const agent = "20000000-0000-4000-8000-000000000001";
    const account = "30000000-0000-4000-8000-000000000001";
    await client.query("INSERT INTO public.workspaces(id) VALUES($1),($2)", [workspace, otherWorkspace]);
    await client.query("INSERT INTO public.profiles(id,full_name,email) VALUES($1,'Workspace Owner','owner@example.test')", [owner]);
    await client.query("INSERT INTO public.workspace_members(id,workspace_id,user_id,role,status) VALUES(gen_random_uuid(),$1,$2,'owner','active')", [workspace,owner]);
    await client.query("INSERT INTO public.agents(id,workspace_id) VALUES($1,$2)", [agent, workspace]);
    await client.query("INSERT INTO public.channel_accounts(id,workspace_id,channel,external_account_id) VALUES($1,$2,'webchat','webchat:test')", [account, workspace]);
    const publicHash = "a".repeat(64);
    const config = await client.query(`
      INSERT INTO public.webchat_configs(workspace_id,channel_account_id,agent_id,public_key_hash,public_key_prefix,allowed_origins,is_enabled)
      VALUES($1,$2,$3,$4,$5,ARRAY['https://shop.example'],true)
      RETURNING id
    `, [workspace, account, agent, publicHash, "aw_live_12345678"]);
    const contact = "40000000-0000-4000-8000-000000000001";
    const conversation = "50000000-0000-4000-8000-000000000001";
    await client.query("INSERT INTO public.contacts(id,workspace_id,channel,external_contact_id) VALUES($1,$2,'webchat','legacy')", [contact, workspace]);
    await client.query("INSERT INTO public.conversations(id,workspace_id,contact_id,channel_account_id,agent_id) VALUES($1,$2,$3,$4,$5)", [conversation, workspace, contact, account, agent]);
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

    const limitKey = "9".repeat(64);
    for (let index=0; index<30; index+=1) {
      const allowed = await client.query("select public.consume_webchat_rate_limit($1,30) as allowed",[limitKey]);
      assert.equal(allowed.rows[0].allowed,true);
    }
    const blocked = await client.query("select public.consume_webchat_rate_limit($1,30) as allowed",[limitKey]);
    assert.equal(blocked.rows[0].allowed,false);

    await client.query("BEGIN");
    await client.query("SET LOCAL ROLE aiw_app");
    await client.query("select set_config('app.workspace_id',$1,true),set_config('app.user_id',$2,true)",[workspace,owner]);
    const ownRows=await client.query("select count(*)::int as count from public.webchat_configs");
    assert.equal(ownRows.rows[0].count,1);
    await client.query("select set_config('app.user_id',$1,true)",["11000000-0000-4000-8000-000000000099"]);
    const otherRows=await client.query("select count(*)::int as count from public.webchat_configs");
    assert.equal(otherRows.rows[0].count,0);
    await client.query("COMMIT");

    const configResult = await client.query("select * from public.get_public_webchat_config($1,$2)", [publicHash,"https://shop.example"]);
    assert.equal(configResult.rows[0]?.display_name,"Support");
    const deniedConfig = await client.query("select * from public.get_public_webchat_config($1,$2)", [publicHash,"https://attacker.example"]);
    assert.equal(deniedConfig.rows.length,0);

    const ipHash = "e".repeat(64);
    const visitorHash = "f".repeat(64);
    const session = await client.query(
      "select * from public.create_public_webchat_session($1,$2,$3,$4)",
      [publicHash,"https://shop.example",ipHash,visitorHash],
    );
    assert.equal(session.rows.length,1);
    assert.equal(session.rows[0].workspace_id,workspace);
    assert.equal(session.rows[0].agent_id,agent);

    const concurrentVisitorHash = "8".repeat(64);
    const concurrentSessions = await Promise.all([
      pool.query("select * from public.create_public_webchat_session($1,$2,$3,$4)", [publicHash,"https://shop.example","2".repeat(64),concurrentVisitorHash]),
      pool.query("select * from public.create_public_webchat_session($1,$2,$3,$4)", [publicHash,"https://shop.example","3".repeat(64),concurrentVisitorHash]),
    ]);
    assert.ok(concurrentSessions.every((result) => result.rows.length === 1));
    assert.equal(concurrentSessions[0].rows[0].conversation_id,concurrentSessions[1].rows[0].conversation_id);
    assert.equal(concurrentSessions[0].rows[0].contact_id,concurrentSessions[1].rows[0].contact_id);
    const concurrentCounts = await client.query(`
      select
        (select count(*)::int from public.webchat_sessions where visitor_token_hash=$1) as sessions,
        (select count(*)::int from public.contacts where workspace_id=$2 and channel='webchat' and external_contact_id='visitor:'||left($1,40)) as contacts,
        (select count(*)::int from public.conversations where workspace_id=$2 and contact_id=(select contact_id from public.webchat_sessions where visitor_token_hash=$1)) as conversations
    `, [concurrentVisitorHash,workspace]);
    assert.deepEqual(concurrentCounts.rows[0], { sessions: 1, contacts: 1, conversations: 1 });

    await client.query("update public.webchat_sessions set expires_at=now()-interval '1 day' where visitor_token_hash=$1",[visitorHash]);
    const renewed=await client.query(
      "select * from public.create_public_webchat_session($1,$2,$3,$4)",
      [publicHash,"https://shop.example",ipHash,visitorHash],
    );
    assert.equal(renewed.rows.length,1);
    const renewedStatus=await client.query("select status from public.webchat_sessions where visitor_token_hash=$1",[visitorHash]);
    assert.equal(renewedStatus.rows[0].status,"active");
    const openStatus=await client.query("select * from public.get_public_webchat_status($1,$2)",[visitorHash,"https://shop.example"]);
    assert.equal(openStatus.rows[0].handoff_active,false);
    await client.query("update public.conversations set status='handed_off' where id=$1",[renewed.rows[0].conversation_id]);
    const handoffStatus=await client.query("select * from public.get_public_webchat_status($1,$2)",[visitorHash,"https://shop.example"]);
    assert.equal(handoffStatus.rows[0].handoff_active,true);
    await client.query("update public.conversations set status='open' where id=$1",[renewed.rows[0].conversation_id]);

    const message = await client.query(
      "select * from public.append_public_webchat_message($1,$2,$3,$4,$5)",
      [visitorHash,"https://shop.example","1".repeat(64),"Hello from the website","clientmsg0001"],
    );
    assert.equal(message.rows.length,1);
    assert.equal(message.rows[0].should_respond,true);
    assert.equal(message.rows[0].actor_user_id,owner);

    const queued=await client.query("select id,status,attempt_count from public.webchat_reply_queue where workspace_id=$1 and message_id=$2",[workspace,message.rows[0].message_id]);
    assert.equal(queued.rows.length,1);
    assert.equal(queued.rows[0].status,"queued");
    const claimed=await client.query("select * from public.claim_due_webchat_replies(1)");
    assert.equal(claimed.rows.length,1);
    assert.equal(claimed.rows[0].actor_user_id,owner);
    const retry=await client.query("select public.fail_webchat_reply($1,'test_failure') as status",[claimed.rows[0].queue_id]);
    assert.equal(retry.rows[0].status,"queued");

    await client.query("BEGIN");
    await client.query("SET LOCAL ROLE aiw_app");
    await client.query("select set_config('app.workspace_id',$1,true),set_config('app.user_id',$2,true)",[workspace,owner]);
    const ownQueue=await client.query("select count(*)::int as count from public.webchat_reply_queue");
    assert.equal(ownQueue.rows[0].count,1);
    await client.query("select set_config('app.user_id',$1,true)",["11000000-0000-4000-8000-000000000099"]);
    const otherQueue=await client.query("select count(*)::int as count from public.webchat_reply_queue");
    assert.equal(otherQueue.rows[0].count,0);
    await client.query("COMMIT");

    await client.query("BEGIN");
    await client.query("SET LOCAL ROLE aiw_app");
    await client.query("select set_config('app.workspace_id',$1,true),set_config('app.user_id',$2,true)",[workspace,owner]);
    const privateNote=await client.query(
      "insert into public.conversation_internal_notes(workspace_id,conversation_id,author_user_id,content) values($1,$2,$3,$4) returning id,content",
      [workspace,conversation,owner,"Customer requested a callback tomorrow."],
    );
    assert.equal(privateNote.rows.length,1);
    assert.equal((await client.query("select count(*)::int as count from public.conversation_internal_notes")).rows[0].count,1);
    await client.query("select set_config('app.user_id',$1,true)",["11000000-0000-4000-8000-000000000099"]);
    assert.equal((await client.query("select count(*)::int as count from public.conversation_internal_notes")).rows[0].count,0);
    await assert.rejects(
      () => client.query(
        "insert into public.conversation_internal_notes(workspace_id,conversation_id,author_user_id,content) values($1,$2,$3,$4)",
        [workspace,conversation,owner,"Attempted cross-user note"],
      ),
      (error) => error.code === "42501",
    );
    await client.query("ROLLBACK");

    const noteSecurity=await client.query(`
      select cls.relrowsecurity as rowsecurity, cls.relforcerowsecurity as forcerowsecurity
       from pg_class cls join pg_namespace ns on ns.oid=cls.relnamespace
       where ns.nspname='public' and cls.relname='conversation_internal_notes'
    `);
    assert.deepEqual(noteSecurity.rows[0],{rowsecurity:true,forcerowsecurity:true});
    assert.equal(await client.query("select has_table_privilege('aiw_app','public.conversation_internal_notes','DELETE') as can_delete").then(r=>r.rows[0].can_delete),false);

    const duplicate = await client.query(
      "select * from public.append_public_webchat_message($1,$2,$3,$4,$5)",
      [visitorHash,"https://shop.example","1".repeat(64),"Hello from the website","clientmsg0001"],
    );
    assert.equal(duplicate.rows[0].message_id,message.rows[0].message_id);
    assert.equal(duplicate.rows[0].should_respond,false);

    const read = await client.query("select * from public.read_public_webchat_messages($1,$2,NULL,50)", [visitorHash,"https://shop.example"]);
    assert.equal(read.rows.length,1);
    assert.equal(read.rows[0].content,"Hello from the website");

    const policies = await client.query(`
      SELECT cls.relname AS tablename, cls.relrowsecurity AS rowsecurity, cls.relforcerowsecurity AS forcerowsecurity
      FROM pg_class cls JOIN pg_namespace ns ON ns.oid=cls.relnamespace
      WHERE ns.nspname='public' AND cls.relname IN ('webchat_configs','webchat_sessions','webchat_rate_limits','webchat_message_receipts','webchat_reply_queue')
      ORDER BY cls.relname
    `);
    assert.equal(policies.rows.length,5);
    assert.ok(policies.rows.every(row=>row.rowsecurity&&row.forcerowsecurity));
    const privileges = await client.query(`
      SELECT has_table_privilege('aiw_app','public.webchat_configs','SELECT') AS config_read,
             has_table_privilege('aiw_app','public.webchat_sessions','INSERT') AS session_insert,
             has_table_privilege('aiw_app','public.webchat_sessions','DELETE') AS session_delete,
             has_table_privilege('aiw_app','public.webchat_reply_queue','SELECT') AS queue_read,
             has_table_privilege('aiw_app','public.webchat_reply_queue','INSERT') AS queue_insert,
             has_function_privilege('aiw_app','public.get_public_webchat_config(text,text)','EXECUTE') AS public_config,
             has_function_privilege('aiw_app','public.claim_due_webchat_replies(integer)','EXECUTE') AS claim_queue,
             has_function_privilege('aiw_app','public.get_public_webchat_status(text,text)','EXECUTE') AS public_status
    `);
    assert.deepEqual(privileges.rows[0], { config_read: true, session_insert: true, session_delete: false, queue_read:true, queue_insert:false, public_config:true, claim_queue:true, public_status:true });
  } finally {
    client.release();
    await pool.end();
  }
});
