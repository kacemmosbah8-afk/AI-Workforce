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
CREATE OR REPLACE FUNCTION public.claim_due_workflows(p_limit integer DEFAULT 10)
RETURNS SETOF public.workflows
LANGUAGE sql
SECURITY DEFINER
SET search_path=pg_catalog,public
AS $
  WITH due AS (
    SELECT id
      FROM public.workflows
     WHERE enabled=true
       AND trigger_type='scheduled'
       AND next_run_at IS NOT NULL
       AND next_run_at<=clock_timestamp()
     ORDER BY next_run_at,id
     FOR UPDATE SKIP LOCKED
     LIMIT greatest(1,least(coalesce(p_limit,10),50))
  )
  SELECT w.*
    FROM public.workflows w
    JOIN due d ON d.id=w.id
   ORDER BY w.next_run_at,w.id
$;

REVOKE ALL ON FUNCTION public.claim_due_workflows(integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.claim_due_workflows(integer) TO aiw_app;

COMMIT;
