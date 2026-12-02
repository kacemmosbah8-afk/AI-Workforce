-- Inventory quantities and an append-only stock movement ledger.
BEGIN;

ALTER TABLE public.products
  ADD COLUMN IF NOT EXISTS stock_quantity integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS low_stock_threshold integer NOT NULL DEFAULT 5,
  ADD COLUMN IF NOT EXISTS track_inventory boolean NOT NULL DEFAULT false;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conname='products_stock_quantity_check'
       AND conrelid='public.products'::regclass
  ) THEN
    ALTER TABLE public.products
      ADD CONSTRAINT products_stock_quantity_check CHECK (stock_quantity >= 0) NOT VALID;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conname='products_low_stock_threshold_check'
       AND conrelid='public.products'::regclass
  ) THEN
    ALTER TABLE public.products
      ADD CONSTRAINT products_low_stock_threshold_check CHECK (low_stock_threshold >= 0) NOT VALID;
  END IF;
END;
$$;

ALTER TABLE public.products VALIDATE CONSTRAINT products_stock_quantity_check;
ALTER TABLE public.products VALIDATE CONSTRAINT products_low_stock_threshold_check;
-- Existing products remain untracked; newly created products track inventory by default.
ALTER TABLE public.products ALTER COLUMN track_inventory SET DEFAULT true;

CREATE TABLE IF NOT EXISTS public.inventory_movements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL,
  product_id uuid NOT NULL,
  movement_type text NOT NULL CHECK (movement_type IN ('manual_adjustment','order_reserve','order_restock')),
  quantity_delta integer NOT NULL CHECK (quantity_delta <> 0),
  reason text NOT NULL CHECK (length(btrim(reason)) BETWEEN 1 AND 200),
  reference_type text NULL CHECK (reference_type IN ('order')),
  reference_id uuid NULL,
  idempotency_key text NOT NULL,
  actor_user_id uuid NULL REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT inventory_movements_workspace_product_fk
    FOREIGN KEY (workspace_id,product_id)
    REFERENCES public.products(workspace_id,id) ON DELETE RESTRICT,
  CONSTRAINT inventory_movements_reference_shape_check
    CHECK ((reference_type IS NULL AND reference_id IS NULL) OR (reference_type='order' AND reference_id IS NOT NULL)),
  CONSTRAINT inventory_movements_workspace_idempotency_key
    UNIQUE(workspace_id,idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_inventory_movements_product_time
  ON public.inventory_movements(workspace_id,product_id,created_at DESC);
CREATE INDEX IF NOT EXISTS idx_inventory_movements_reference
  ON public.inventory_movements(workspace_id,reference_type,reference_id)
  WHERE reference_id IS NOT NULL;

ALTER TABLE public.inventory_movements ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.inventory_movements FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS inventory_movements_member_access ON public.inventory_movements;
CREATE POLICY inventory_movements_member_access ON public.inventory_movements
  USING (
    workspace_id::text=current_setting('app.workspace_id',true)
    AND EXISTS (
      SELECT 1 FROM public.workspace_members m
       WHERE m.workspace_id=inventory_movements.workspace_id
         AND m.user_id::text=current_setting('app.user_id',true)
         AND m.status='active'
    )
  )
  WITH CHECK (
    workspace_id::text=current_setting('app.workspace_id',true)
    AND (actor_user_id IS NULL OR actor_user_id::text=current_setting('app.user_id',true))
    AND EXISTS (
      SELECT 1 FROM public.workspace_members m
       WHERE m.workspace_id=inventory_movements.workspace_id
         AND m.user_id::text=current_setting('app.user_id',true)
         AND m.status='active'
    )
  );

GRANT SELECT,INSERT ON public.inventory_movements TO aiw_app;
REVOKE UPDATE,DELETE,TRUNCATE ON public.inventory_movements FROM aiw_app;

COMMIT;
