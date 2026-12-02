-- CRM pipeline stages and workspace-member ownership.
-- Existing contacts remain in the lead stage; no customer records are rewritten.
BEGIN;

ALTER TABLE public.contacts
  ADD COLUMN IF NOT EXISTS lifecycle_stage text NOT NULL DEFAULT 'lead',
  ADD COLUMN IF NOT EXISTS assigned_user_id uuid;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conname='contacts_lifecycle_stage_check'
       AND conrelid='public.contacts'::regclass
  ) THEN
    ALTER TABLE public.contacts
      ADD CONSTRAINT contacts_lifecycle_stage_check
      CHECK (lifecycle_stage IN ('lead','qualified','proposal','customer','lost')) NOT VALID;
  END IF;
END;
$$;

ALTER TABLE public.contacts
  VALIDATE CONSTRAINT contacts_lifecycle_stage_check;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conname='contacts_workspace_assigned_user_fk'
       AND conrelid='public.contacts'::regclass
  ) THEN
    ALTER TABLE public.contacts
      ADD CONSTRAINT contacts_workspace_assigned_user_fk
      FOREIGN KEY (workspace_id,assigned_user_id)
      REFERENCES public.workspace_members(workspace_id,user_id)
      ON DELETE SET NULL (assigned_user_id) NOT VALID;
  END IF;
END;
$$;

ALTER TABLE public.contacts
  VALIDATE CONSTRAINT contacts_workspace_assigned_user_fk;

CREATE INDEX IF NOT EXISTS idx_contacts_workspace_stage_updated
  ON public.contacts(workspace_id,lifecycle_stage,updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_contacts_workspace_assignee
  ON public.contacts(workspace_id,assigned_user_id)
  WHERE assigned_user_id IS NOT NULL;

COMMIT;
