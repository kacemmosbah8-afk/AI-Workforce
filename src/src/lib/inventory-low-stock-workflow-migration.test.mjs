import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { Pool } from "pg";

const databaseUrl = process.env.MIGRATION_TEST_DATABASE_URL;

test("inventory low-stock events fire only when tracked stock enters the low state", { skip: !databaseUrl }, async () => {
  const pool = new Pool({ connectionString: databaseUrl, max: 2, connectionTimeoutMillis: 5000 });
  const client = await pool.connect();
  try {
    await client.query("DROP SCHEMA public CASCADE; CREATE SCHEMA public; GRANT ALL ON SCHEMA public TO postgres; GRANT USAGE ON SCHEMA public TO PUBLIC;");
    await client.query(`
      CREATE TABLE public.workflow_event_queue(
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),workspace_id uuid NOT NULL,event_type text NOT NULL,
        payload jsonb NOT NULL DEFAULT '{}',created_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT workflow_event_queue_event_type_check CHECK(event_type IN ('order.created','appointment.created','contact.created','order.updated','appointment.updated','contact.updated'))
      );
      CREATE TABLE public.workflows(
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),workspace_id uuid NOT NULL,trigger_type text NOT NULL,
        schedule_frequency text,schedule_timezone text,next_run_at timestamptz,event_type text,
        enabled boolean NOT NULL DEFAULT true,
        CONSTRAINT workflows_trigger_consistency CHECK(
          (trigger_type='manual' AND schedule_frequency IS NULL AND next_run_at IS NULL AND event_type IS NULL)
          OR (trigger_type='scheduled' AND schedule_frequency IS NOT NULL AND next_run_at IS NOT NULL AND event_type IS NULL)
          OR (trigger_type='event' AND schedule_frequency IS NULL AND next_run_at IS NULL AND event_type IN ('order.created','appointment.created','contact.created','order.updated','appointment.updated','contact.updated'))
        )
      );
      CREATE TABLE public.products(
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),workspace_id uuid NOT NULL,stock_quantity integer NOT NULL DEFAULT 0,
        low_stock_threshold integer NOT NULL DEFAULT 5,track_inventory boolean NOT NULL DEFAULT false,
        updated_at timestamptz NOT NULL DEFAULT now()
      );
    `);
    const migration = await readFile(new URL("../../migrations/20261221_inventory_low_stock_workflows.sql", import.meta.url), "utf8");
    await client.query(migration);
    const workspace = "10000000-0000-4000-8000-000000000001";
    const inserted = await client.query(
      "INSERT INTO public.products(workspace_id,stock_quantity,low_stock_threshold,track_inventory) VALUES($1,8,5,true),($1,1,5,false) RETURNING id,track_inventory",
      [workspace],
    );
    const tracked = inserted.rows.find((row) => row.track_inventory).id;
    const untracked = inserted.rows.find((row) => !row.track_inventory).id;

    await client.query("UPDATE public.products SET stock_quantity=4 WHERE id=$1", [tracked]);
    let events = await client.query("SELECT event_type,payload FROM public.workflow_event_queue");
    assert.equal(events.rows.length,1);
    assert.equal(events.rows[0].event_type,"inventory.low_stock");
    assert.equal(events.rows[0].payload.stock_quantity,4);

    await client.query("UPDATE public.products SET stock_quantity=2 WHERE id=$1", [tracked]);
    events = await client.query("SELECT id FROM public.workflow_event_queue");
    assert.equal(events.rows.length,1);

    await client.query("UPDATE public.products SET stock_quantity=8 WHERE id=$1", [tracked]);
    await client.query("UPDATE public.products SET stock_quantity=3 WHERE id=$1", [tracked]);
    events = await client.query("SELECT id FROM public.workflow_event_queue");
    assert.equal(events.rows.length,2);

    await client.query("UPDATE public.products SET track_inventory=true WHERE id=$1", [untracked]);
    events = await client.query("SELECT id FROM public.workflow_event_queue");
    assert.equal(events.rows.length,3);

    await client.query(
      "INSERT INTO public.workflows(workspace_id,trigger_type,event_type) VALUES($1,'event','inventory.low_stock')",
      [workspace],
    );
    await assert.rejects(
      () => client.query("INSERT INTO public.workflows(workspace_id,trigger_type,event_type) VALUES($1,'event','unknown.event')", [workspace]),
      (error) => error.code === "23514",
    );
  } finally {
    client.release();
    await pool.end();
  }
});
