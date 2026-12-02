-- Emit a single event whenever tracked stock crosses into a low-stock state.
BEGIN;

ALTER TABLE public.workflow_event_queue
  DROP CONSTRAINT IF EXISTS workflow_event_queue_event_type_check;
ALTER TABLE public.workflow_event_queue
  ADD CONSTRAINT workflow_event_queue_event_type_check
  CHECK (event_type IN (
    'order.created','appointment.created','contact.created',
    'order.updated','appointment.updated','contact.updated',
    'inventory.low_stock'
  ));

ALTER TABLE public.workflows
  DROP CONSTRAINT IF EXISTS workflows_trigger_consistency;
ALTER TABLE public.workflows
  ADD CONSTRAINT workflows_trigger_consistency
  CHECK (
    (trigger_type='manual' AND schedule_frequency IS NULL AND next_run_at IS NULL AND event_type IS NULL)
    OR
    (trigger_type='scheduled' AND schedule_frequency IS NOT NULL AND next_run_at IS NOT NULL AND event_type IS NULL)
    OR
    (trigger_type='event' AND schedule_frequency IS NULL AND next_run_at IS NULL
      AND event_type IN (
        'order.created','appointment.created','contact.created',
        'order.updated','appointment.updated','contact.updated',
        'inventory.low_stock'
      ))
  ) NOT VALID;

CREATE OR REPLACE FUNCTION public.enqueue_inventory_low_stock_event()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path=pg_catalog,public
AS $inventory$
DECLARE
  was_low boolean := false;
BEGIN
  IF TG_OP='UPDATE' THEN
    was_low := OLD.track_inventory AND OLD.stock_quantity <= OLD.low_stock_threshold;
  END IF;
  IF NEW.track_inventory
     AND NEW.stock_quantity <= NEW.low_stock_threshold
     AND NOT was_low THEN
    INSERT INTO public.workflow_event_queue(workspace_id,event_type,payload)
    VALUES (
      NEW.workspace_id,
      'inventory.low_stock',
      jsonb_build_object(
        'record_id',NEW.id,
        'stock_quantity',NEW.stock_quantity,
        'low_stock_threshold',NEW.low_stock_threshold
      )
    );
  END IF;
  RETURN NEW;
END;
$inventory$;

DROP TRIGGER IF EXISTS products_enqueue_inventory_low_stock_event ON public.products;
CREATE TRIGGER products_enqueue_inventory_low_stock_event
AFTER INSERT OR UPDATE OF stock_quantity,low_stock_threshold,track_inventory ON public.products
FOR EACH ROW EXECUTE FUNCTION public.enqueue_inventory_low_stock_event();

REVOKE ALL ON FUNCTION public.enqueue_inventory_low_stock_event() FROM PUBLIC;

COMMIT;
