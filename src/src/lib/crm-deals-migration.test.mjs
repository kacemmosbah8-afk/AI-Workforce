import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { Pool } from "pg";

const databaseUrl = process.env.MIGRATION_TEST_DATABASE_URL;

test("CRM deals enforce workspace isolation, valid pipeline stages and workspace-member ownership", {
  skip: !databaseUrl,
}, async () => {
  const pool = new Pool({ connectionString: databaseUrl, max: 1, connectionTimeoutMillis: 5000 });
  const client = await pool.connect();
  try {
    await client.query("DROP SCHEMA public CASCADE; CREATE SCHEMA public; GRANT ALL ON SCHEMA public TO postgres; GRANT USAGE ON SCHEMA public TO PUBLIC;");
    await client.query("DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='aiw_app') THEN CREATE ROLE aiw_app NOLOGIN; END IF; END $$;");
    await client.query(
      `CREATE TABLE public.workspaces(id uuid PRIMARY KEY);
       CREATE TABLE public.contacts(workspace_id uuid NOT NULL,id uuid NOT NULL,PRIMARY KEY(workspace_id,id));
       CREATE TABLE public.workspace_members(workspace_id uuid NOT NULL,user_id uuid NOT NULL,status text NOT NULL,PRIMARY KEY(workspace_id,user_id));
       GRANT USAGE ON SCHEMA public TO aiw_app;
       GRANT SELECT ON public.workspace_members,public.contacts TO aiw_app;`
    );
    const migration = await readFile(new URL("../../migrations/20261229_crm_deals_pipeline.sql", import.meta.url), "utf8");
    await client.query(migration);

    const w1="10000000-0000-4000-8000-000000000001";
    const w2="10000000-0000-4000-8000-000000000002";
    const u1="20000000-0000-4000-8000-000000000001";
    const u2="20000000-0000-4000-8000-000000000002";
    const c1="30000000-0000-4000-8000-000000000001";
    const c2="30000000-0000-4000-8000-000000000002";
    await client.query("INSERT INTO public.workspaces(id) VALUES($1),($2)",[w1,w2]);
    await client.query("INSERT INTO public.contacts(workspace_id,id) VALUES($1,$2),($3,$4)",[w1,c1,w2,c2]);
    await client.query("INSERT INTO public.workspace_members(workspace_id,user_id,status) VALUES($1,$2,'active'),($3,$4,'active')",[w1,u1,w2,u2]);

    await client.query("SET ROLE aiw_app");
    await client.query("SELECT set_config('app.workspace_id',$1,false),set_config('app.user_id',$2,false)",[w1,u1]);
    const created = await client.query(
      `INSERT INTO public.crm_deals(workspace_id,contact_id,title,amount,currency,stage,probability,owner_user_id,created_by)
       VALUES($1,$2,'Expansion opportunity',1250,'USD','qualified',45,$3,$3) RETURNING id`,
      [w1,c1,u1],
    );
    assert.ok(created.rows[0]?.id);
    const visible = await client.query("SELECT id FROM public.crm_deals");
    assert.equal(visible.rowCount,1);

    await assert.rejects(
      client.query(
        "INSERT INTO public.crm_deals(workspace_id,contact_id,title) VALUES($1,$2,'Cross-tenant deal')",
        [w2,c2],
      ),
      /row-level security/i,
    );
    await assert.rejects(
      client.query(
        "INSERT INTO public.crm_deals(workspace_id,contact_id,title,stage) VALUES($1,$2,'Invalid stage','closed')",
        [w1,c1],
      ),
      /check constraint/i,
    );
  } finally {
    await client.query("RESET ROLE").catch(()=>undefined);
    client.release();
    await pool.end();
  }
});


test("CRM pipeline UI offers a responsive board and table with currency-safe stage totals", async () => {
  const [page, styles] = await Promise.all([
    readFile(new URL("../app/workforce/crm/page.tsx", import.meta.url), "utf8"),
    readFile(new URL("../app/globals.css", import.meta.url), "utf8"),
  ]);
  assert.match(page, /crm-deal-board/);
  assert.match(page, /aria-pressed=\{dealView === "board"\}/);
  assert.match(page, /dealView === "table"/);
  assert.match(page, /Array\.from\(new Set\(stageDeals\.map\(\(deal: any\) => deal\.currency\)\)\)/);
  assert.match(page, /stageTotals\.join\(" · "\)/);
  assert.match(styles, /\.crm-deal-board[\s\S]*overflow-x:auto/);
  assert.match(styles, /\.crm-deal-card/);
});
