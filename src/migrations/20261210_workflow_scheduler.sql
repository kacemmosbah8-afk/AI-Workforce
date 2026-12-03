-- Scheduled workflow support. Scheduling metadata lives on the tenant-owned workflow row.
BEGIN;

ALTER TABLE public.workflows
  ADD COLUMN IF NOT EXISTS schedule_frequency text,
  ADD COLUMN IF NOT EXISTS schedule_timezone text NOT NULL DEFAULT 'UTC',
  ADD COLUMN IF NOT EXISTS next_run_at timestamptz,
  ADD COLUMN IF NOT EXISTS last_run_at timestamptz;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conrelid='public.workflows'::regclass
       AND conname='workflows_schedule_frequency_allowed'
  ) THEN
    ALTER TABLE public.workflows
      ADD CONSTRAINT workflows_schedule_frequency_allowed
      CHECK (schedule_frequency IS NULL OR schedule_frequency IN ('hourly','daily','weekly'));
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conrelid='public.workflows'::regclass
       AND conname='workflows_schedule_trigger_consistency'
  ) THEN
    ALTER TABLE public.workflows
      ADD CONSTRAINT workflows_schedule_trigger_consistency
      CHECK (
        (trigger_type='scheduled' AND schedule_frequency IS NOT NULL AND next_run_at IS NOT NULL)
        OR
        (trigger_type<>'scheduled' AND schedule_frequency IS NULL AND next_run_at IS NULL)
      ) NOT VALID;
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_workflows_due_schedule
  ON public.workflows(next_run_at, id)
  WHERE enabled=true AND trigger_type='scheduled' AND next_run_at IS NOT NULL;


-- The cron worker claims rows under row locks. SKIP LOCKED allows multiple
-- worker instances without double-claiming a scheduled workflow.

CREATE OR REPLACE FUNCTION public.next_workflow_run(
  p_frequency text,
  p_timezone text,
  p_previous timestamptz,
  p_now timestamptz DEFAULT clock_timestamp()
)
RETURNS timestamptz
LANGUAGE plpgsql
STABLE
SET search_path=pg_catalog,public
AS $workflow$
DECLARE
  local_now timestamp without time zone;
  local_previous timestamp without time zone;
  candidate timestamp without time zone;
  target_dow integer;
  current_dow integer;
  day_offset integer;
BEGIN
  IF p_timezone IS NULL OR NOT EXISTS (SELECT 1 FROM pg_timezone_names WHERE name=p_timezone) THEN
    RAISE EXCEPTION 'Invalid workflow timezone';
  END IF;
  local_now := p_now AT TIME ZONE p_timezone;
  local_previous := p_previous AT TIME ZONE p_timezone;

  IF p_frequency='hourly' THEN
    RETURN p_now + interval '1 hour';
  ELSIF p_frequency='daily' THEN
    candidate := (local_now::date + 1) + local_previous::time;
    RETURN candidate AT TIME ZONE p_timezone;
  ELSIF p_frequency='weekly' THEN
    target_dow := extract(dow from local_previous)::integer;
    current_dow := extract(dow from local_now)::integer;
    day_offset := (target_dow - current_dow + 7) % 7;
    candidate := (local_now::date + day_offset) + local_previous::time;
    IF candidate <= local_now THEN
      candidate := candidate + interval '7 days';
    END IF;
    RETURN candidate AT TIME ZONE p_timezone;
  END IF;
  RAISE EXCEPTION 'Unsupported workflow schedule frequency';
END;
$workflow$;

DROP FUNCTION IF EXISTS public.claim_due_workflows(integer);
CREATE FUNCTION public.claim_due_workflows(p_limit integer DEFAULT 10)
RETURNS TABLE(workspace_id uuid, workflow_id uuid)
LANGUAGE sql
SECURITY DEFINER
SET search_path=pg_catalog,public
AS $claim$
  WITH due AS (
    SELECT w.id,w.workspace_id,w.next_run_at
      FROM public.workflows w
     WHERE w.enabled=true
       AND w.trigger_type='scheduled'
       AND w.next_run_at IS NOT NULL
       AND w.next_run_at<=clock_timestamp()
     ORDER BY w.next_run_at,w.id
     FOR UPDATE SKIP LOCKED
     LIMIT greatest(1,least(coalesce(p_limit,10),50))
  )
  SELECT d.workspace_id,d.id
    FROM due d
   ORDER BY d.next_run_at,d.id
$claim$;

REVOKE ALL ON FUNCTION public.claim_due_workflows(integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.next_workflow_run(text,text,timestamptz,timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.next_workflow_run(text,text,timestamptz,timestamptz) TO aiw_app;
GRANT EXECUTE ON FUNCTION public.claim_due_workflows(integer) TO aiw_app;

COMMIT;
