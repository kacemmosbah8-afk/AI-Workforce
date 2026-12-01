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

COMMIT;
