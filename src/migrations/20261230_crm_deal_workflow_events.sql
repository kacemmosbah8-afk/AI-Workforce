-- Let business workflows react to CRM pipeline lifecycle changes.
-- Event rows are inserted by PostgreSQL triggers in the same transaction as each deal write.
BEGIN;

ALTER TABLE public.workflow_event_queue
  DROP CONSTRAINT IF EXISTS workflow_event_queue_event_type_check;
ALTER TABLE public.workflow_event_queue
  ADD CONSTRAINT workflow_event_queue_event_type_check
  CHECK (event_type IN (
    'order.created','appointment.created','contact.created',
    'order.updated','appointment.updated','contact.updated',
    'deal.created','deal.updated'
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
        'deal.created','deal.updated','inventory.low_stock'
      ))
  ) NOT VALID;

DROP TRIGGER IF EXISTS crm_deals_enqueue_created_workflow_event ON public.crm_deals;
CREATE TRIGGER crm_deals_enqueue_created_workflow_event
AFTER INSERT ON public.crm_deals
FOR EACH ROW EXECUTE FUNCTION public.enqueue_workflow_event('deal.created');

DROP TRIGGER IF EXISTS crm_deals_enqueue_updated_workflow_event ON public.crm_deals;
CREATE TRIGGER crm_deals_enqueue_updated_workflow_event
AFTER UPDATE ON public.crm_deals
FOR EACH ROW
WHEN (OLD IS DISTINCT FROM NEW)
EXECUTE FUNCTION public.enqueue_workflow_event('deal.updated');

COMMIT;
