-- Attribute orders to the trusted execution path that created them.
-- This is order-origin telemetry, not causal marketing attribution.
BEGIN;

ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS origin_type text NOT NULL DEFAULT 'manual',
  ADD COLUMN IF NOT EXISTS origin_agent_id uuid;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conrelid='public.orders'::regclass
       AND conname='orders_origin_type_allowed'
  ) THEN
    ALTER TABLE public.orders
      ADD CONSTRAINT orders_origin_type_allowed
      CHECK (origin_type IN ('manual','ai_employee','workflow','api'));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conrelid='public.orders'::regclass
       AND conname='orders_origin_agent_fk'
  ) THEN
    ALTER TABLE public.orders
      ADD CONSTRAINT orders_origin_agent_fk
      FOREIGN KEY (workspace_id,origin_agent_id)
      REFERENCES public.agents(workspace_id,id)
      ON DELETE SET NULL (origin_agent_id);
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_orders_workspace_origin_created
  ON public.orders(workspace_id,origin_type,created_at DESC);

CREATE INDEX IF NOT EXISTS idx_orders_workspace_agent_created
  ON public.orders(workspace_id,origin_agent_id,created_at DESC)
  WHERE origin_agent_id IS NOT NULL;

COMMIT;
