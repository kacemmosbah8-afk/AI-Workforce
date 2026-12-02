-- Tenant-safe task assignment to active workspace members.
BEGIN;

ALTER TABLE public.business_tasks
  ADD COLUMN IF NOT EXISTS assigned_user_id uuid NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conname='business_tasks_workspace_assignee_fk'
       AND conrelid='public.business_tasks'::regclass
  ) THEN
    ALTER TABLE public.business_tasks
      ADD CONSTRAINT business_tasks_workspace_assignee_fk
      FOREIGN KEY (workspace_id,assigned_user_id)
      REFERENCES public.workspace_members(workspace_id,user_id)
      ON DELETE SET NULL (assigned_user_id)
      NOT VALID;
  END IF;
END;
$$;

ALTER TABLE public.business_tasks
  VALIDATE CONSTRAINT business_tasks_workspace_assignee_fk;

CREATE INDEX IF NOT EXISTS idx_business_tasks_workspace_assignee_status
  ON public.business_tasks(workspace_id,assigned_user_id,status,created_at DESC)
  WHERE assigned_user_id IS NOT NULL;

COMMIT;
