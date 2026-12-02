-- Durable event-driven workflow triggers.
BEGIN;

ALTER TABLE public.workflows
  ADD COLUMN IF NOT EXISTS event_type text;

ALTER TABLE public.workflows
  DROP CONSTRAINT IF EXISTS workflows_schedule_trigger_consistency;

ALTER TABLE public.workflows
  ADD CONSTRAINT workflows_trigger_consistency
  CHECK (
    (trigger_type='manual' AND schedule_frequency IS NULL AND next_run_at IS NULL AND event_type IS NULL)
    OR
    (trigger_type='scheduled' AND schedule_frequency IS NOT NULL AND next_run_at IS NOT NULL AND event_type IS NULL)
    OR
    (trigger_type='event' AND schedule_frequency IS NULL AND next_run_at IS NULL
      AND event_type IN ('order.created','appointment.created','contact.created'))
  ) NOT VALID;

CREATE TABLE IF NOT EXISTS public.workflow_event_queue (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL,
  event_type text NOT NULL CHECK (event_type IN ('order.created','appointment.created','contact.created')),
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  available_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  processed_at timestamptz,
  last_error text,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE INDEX IF NOT EXISTS idx_workflow_event_queue_due
  ON public.workflow_event_queue(available_at, created_at, id)
  WHERE processed_at IS NULL;

ALTER TABLE public.workflow_runs
  ADD COLUMN IF NOT EXISTS event_id uuid;

CREATE UNIQUE INDEX IF NOT EXISTS idx_workflow_runs_event_workflow_once
  ON public.workflow_runs(event_id, workflow_id)
  WHERE event_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_workflows_event_match
  ON public.workflows(workspace_id, event_type)
  WHERE enabled=true AND trigger_type='event';

CREATE OR REPLACE FUNCTION public.enqueue_workflow_event()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path=pg_catalog,public
AS $enqueue$
DECLARE
  event_name text;
BEGIN
  event_name := TG_ARGV[0];
  -- Prevent event workflows that create appointments from recursively triggering themselves.
  IF TG_TABLE_NAME='appointments' THEN
    IF to_jsonb(NEW)->>'source'='workflow' THEN
      RETURN NEW;
    END IF;
  END IF;
  INSERT INTO public.workflow_event_queue(workspace_id,event_type,payload)
  VALUES (NEW.workspace_id,event_name,jsonb_build_object('record_id',NEW.id));
  RETURN NEW;
END;
$enqueue$;

DROP TRIGGER IF EXISTS orders_enqueue_workflow_event ON public.orders;
CREATE TRIGGER orders_enqueue_workflow_event
AFTER INSERT ON public.orders
FOR EACH ROW EXECUTE FUNCTION public.enqueue_workflow_event('order.created');

DROP TRIGGER IF EXISTS appointments_enqueue_workflow_event ON public.appointments;
CREATE TRIGGER appointments_enqueue_workflow_event
AFTER INSERT ON public.appointments
FOR EACH ROW EXECUTE FUNCTION public.enqueue_workflow_event('appointment.created');

DROP TRIGGER IF EXISTS contacts_enqueue_workflow_event ON public.contacts;
CREATE TRIGGER contacts_enqueue_workflow_event
AFTER INSERT ON public.contacts
FOR EACH ROW EXECUTE FUNCTION public.enqueue_workflow_event('contact.created');

CREATE OR REPLACE FUNCTION public.claim_due_workflow_events(p_limit integer DEFAULT 20)
RETURNS TABLE(workspace_id uuid, event_id uuid)
LANGUAGE sql
SECURITY DEFINER
SET search_path=pg_catalog,public
AS $claim$
  SELECT q.workspace_id,q.id
    FROM public.workflow_event_queue q
   WHERE q.processed_at IS NULL
     AND q.available_at<=clock_timestamp()
     AND q.attempts<12
   ORDER BY q.available_at,q.created_at,q.id
   FOR UPDATE SKIP LOCKED
   LIMIT greatest(1,least(coalesce(p_limit,20),100))
$claim$;

REVOKE ALL ON FUNCTION public.enqueue_workflow_event() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.claim_due_workflow_events(integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.claim_due_workflow_events(integer) TO aiw_app;
GRANT SELECT, UPDATE ON public.workflow_event_queue TO aiw_app;

COMMIT;
