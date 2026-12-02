-- Expand event workflows to react to meaningful business record updates.
BEGIN;

ALTER TABLE public.workflow_event_queue
  DROP CONSTRAINT IF EXISTS workflow_event_queue_event_type_check;
ALTER TABLE public.workflow_event_queue
  ADD CONSTRAINT workflow_event_queue_event_type_check
  CHECK (event_type IN (
    'order.created','appointment.created','contact.created',
    'order.updated','appointment.updated','contact.updated'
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
        'order.updated','appointment.updated','contact.updated'
      ))
  ) NOT VALID;

DROP TRIGGER IF EXISTS orders_enqueue_workflow_update_event ON public.orders;
CREATE TRIGGER orders_enqueue_workflow_update_event
AFTER UPDATE ON public.orders
FOR EACH ROW
WHEN (OLD IS DISTINCT FROM NEW)
EXECUTE FUNCTION public.enqueue_workflow_event('order.updated');

DROP TRIGGER IF EXISTS appointments_enqueue_workflow_update_event ON public.appointments;
CREATE TRIGGER appointments_enqueue_workflow_update_event
AFTER UPDATE ON public.appointments
FOR EACH ROW
WHEN (OLD IS DISTINCT FROM NEW)
EXECUTE FUNCTION public.enqueue_workflow_event('appointment.updated');

DROP TRIGGER IF EXISTS contacts_enqueue_workflow_update_event ON public.contacts;
CREATE TRIGGER contacts_enqueue_workflow_update_event
AFTER UPDATE ON public.contacts
FOR EACH ROW
WHEN (OLD IS DISTINCT FROM NEW)
EXECUTE FUNCTION public.enqueue_workflow_event('contact.updated');

COMMIT;
