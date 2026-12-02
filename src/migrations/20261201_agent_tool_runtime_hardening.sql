-- AI employee tool integrity hardening.
-- Apply only to dedicated non-production branches until separately reviewed for release.
BEGIN;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname='appointments_workspace_contact_fk'
      AND conrelid='public.appointments'::regclass
  ) THEN
    ALTER TABLE public.appointments
      ADD CONSTRAINT appointments_workspace_contact_fk
      FOREIGN KEY (workspace_id,contact_id)
      REFERENCES public.contacts(workspace_id,id)
      ON DELETE SET NULL (contact_id)
      NOT VALID;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname='appointments_workspace_agent_fk'
      AND conrelid='public.appointments'::regclass
  ) THEN
    ALTER TABLE public.appointments
      ADD CONSTRAINT appointments_workspace_agent_fk
      FOREIGN KEY (workspace_id,agent_id)
      REFERENCES public.agents(workspace_id,id)
      ON DELETE SET NULL (agent_id)
      NOT VALID;
  END IF;
END;
$$;

ALTER TABLE public.appointments
  VALIDATE CONSTRAINT appointments_workspace_contact_fk;
ALTER TABLE public.appointments
  VALIDATE CONSTRAINT appointments_workspace_agent_fk;

CREATE INDEX IF NOT EXISTS idx_appointments_workspace_contact
  ON public.appointments(workspace_id,contact_id)
  WHERE contact_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_appointments_workspace_agent
  ON public.appointments(workspace_id,agent_id)
  WHERE agent_id IS NOT NULL;

COMMIT;
