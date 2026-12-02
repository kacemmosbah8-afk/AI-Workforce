import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { Pool } from "pg";

const databaseUrl = process.env.MIGRATION_TEST_DATABASE_URL;

test("inventory migration enforces stock constraints, immutable ledger and workspace RLS", { skip: !databaseUrl }, async () => {
  const pool = new Pool({ connectionString: databaseUrl, max: 2, connectionTimeoutMillis: 5000 });
  const client = await pool.connect();
  try {
    await client.query("DROP SCHEMA public CASCADE; CREATE SCHEMA public; GRANT ALL ON SCHEMA public TO postgres; GRANT USAGE ON SCHEMA public TO PUBLIC;");
    await client.query("DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='aiw_app') THEN EXECUTE 'CREATE ROLE aiw_app NOLOGIN'; END IF; END $$;");
    await client.query(`
      CREATE TABLE public.profiles(id uuid PRIMARY KEY);
      CREATE TABLE public.workspace_members(
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),workspace_id uuid NOT NULL,user_id uuid NOT NULL,
        role text NOT NULL,status text NOT NULL,UNIQUE(workspace_id,user_id)
      );
      CREATE TABLE public.products(
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),workspace_id uuid NOT NULL,name text NOT NULL,
        price_minor bigint NOT NULL DEFAULT 0,currency char(3) NOT NULL DEFAULT 'SAR',
        is_active boolean NOT NULL DEFAULT true,attributes jsonb NOT NULL DEFAULT '{}',
        created_at timestamptz NOT NULL DEFAULT now(),updated_at timestamptz NOT NULL DEFAULT now(),
        UNIQUE(workspace_id,id)
      );
    `);
    const workspace = "10000000-0000-4000-8000-000000000001";
    const outsiderWorkspace = "20000000-0000-4000-8000-000000000001";
    const user = "30000000-0000-4000-8000-000000000001";
    await client.query("INSERT INTO public.profiles(id) VALUES($1)", [user]);
    await client.query("INSERT INTO public.workspace_members(workspace_id,user_id,role,status) VALUES($1,$2,'owner','active')", [workspace,user]);
    const products = await client.query(
      "INSERT INTO public.products(workspace_id,name) VALUES($1,'Tracked product'),($2,'Other tenant product') RETURNING id,workspace_id",
      [workspace,outsiderWorkspace],
    );
    const migration = await readFile(new URL("../../migrations/20261219_inventory_management.sql", import.meta.url), "utf8");
    await client.query(migration);

    const firstProduct = products.rows.find((row) => row.workspace_id === workspace).id;
    const otherProduct = products.rows.find((row) => row.workspace_id === outsiderWorkspace).id;
    const stock = await client.query("SELECT stock_quantity,low_stock_threshold,track_inventory FROM public.products WHERE id=$1", [firstProduct]);
    assert.deepEqual(stock.rows[0], { stock_quantity: 0, low_stock_threshold: 5, track_inventory: false });
    await assert.rejects(
      () => client.query("UPDATE public.products SET stock_quantity=-1 WHERE id=$1", [firstProduct]),
      (error) => error.code === "23514",
    );

    await client.query("GRANT SELECT ON public.workspace_members TO aiw_app");
    await client.query("SET ROLE aiw_app");
    await client.query("SELECT set_config('app.workspace_id',$1,false),set_config('app.user_id',$2,false)", [workspace,user]);
    await client.query(
      "INSERT INTO public.inventory_movements(workspace_id,product_id,movement_type,quantity_delta,reason,idempotency_key,actor_user_id) VALUES($1,$2,'manual_adjustment',5,'Opening stock','test:opening',$3)",
      [workspace,firstProduct,user],
    );
    const visible = await client.query("SELECT product_id FROM public.inventory_movements");
    assert.equal(visible.rows.length,1);
    await assert.rejects(
      () => client.query(
        "INSERT INTO public.inventory_movements(workspace_id,product_id,movement_type,quantity_delta,reason,idempotency_key,actor_user_id) VALUES($1,$2,'manual_adjustment',5,'Cross tenant','test:cross',$3)",
        [outsiderWorkspace,otherProduct,user],
      ),
      (error) => error.code === "42501",
    );
    await assert.rejects(
      () => client.query("DELETE FROM public.inventory_movements WHERE idempotency_key='test:opening'"),
      (error) => error.code === "42501",
    );
    await client.query("RESET ROLE");
    const duplicate = await client.query(
      "INSERT INTO public.inventory_movements(workspace_id,product_id,movement_type,quantity_delta,reason,idempotency_key) VALUES($1,$2,'manual_adjustment',1,'Duplicate key','test:opening') ON CONFLICT (workspace_id,idempotency_key) DO NOTHING RETURNING id",
      [workspace,firstProduct],
    );
    assert.equal(duplicate.rows.length,0);
  } finally {
    await client.query("RESET ROLE").catch(() => undefined);
    client.release();
    await pool.end();
  }
});
