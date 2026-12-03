-- Tenant-scoped execution traces for supervisor-led AI employee orchestration.
-- Additive only; production rollout requires a reviewed migration and explicit release approval.
BEGIN;

CREATE TABLE IF NOT EXISTS public.agent_orchestration_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL,
  supervisor_agent_id uuid NOT NULL,
  conversation_id uuid,
  inbound_message_id text,
  message_hash text NOT NULL CHECK (message_hash ~ '^[0-9a-f]{64}$'),
  plan jsonb NOT NULL CHECK (jsonb_typeof(plan) = 'object'),
  results jsonb NOT NULL DEFAULT '[]'::jsonb
    CHECK (jsonb_typeof(results) = 'array' AND jsonb_array_length(results) <= 3),
  status text NOT NULL DEFAULT 'running'
    CHECK (status IN ('running','completed','partial','failed')),
  started_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT agent_orchestration_runs_agent_fk
    FOREIGN KEY (workspace_id, supervisor_agent_id)
    REFERENCES public.agents(workspace_id, id) ON DELETE CASCADE,
  CONSTRAINT agent_orchestration_runs_conversation_fk
    FOREIGN KEY (workspace_id, conversation_id)
    REFERENCES public.conversations(workspace_id, id) ON DELETE CASCADE,
  CONSTRAINT agent_orchestration_runs_completion_check CHECK (
    (status = 'running' AND completed_at IS NULL)
    OR (status <> 'running' AND completed_at IS NOT NULL)
  )
);

CREATE INDEX IF NOT EXISTS idx_agent_orchestration_runs_workspace_started
  ON public.agent_orchestration_runs(workspace_id, started_at DESC);
CREATE INDEX IF NOT EXISTS idx_agent_orchestration_runs_conversation
  ON public.agent_orchestration_runs(workspace_id, conversation_id, started_at DESC)
  WHERE conversation_id IS NOT NULL;

ALTER TABLE public.agent_orchestration_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.agent_orchestration_runs FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS agent_orchestration_runs_workspace_access
  ON public.agent_orchestration_runs;
CREATE POLICY agent_orchestration_runs_workspace_access
  ON public.agent_orchestration_runs
  USING (
    workspace_id::text = current_setting('app.workspace_id', true)
    AND EXISTS (
      SELECT 1 FROM public.workspace_members m
      WHERE m.workspace_id = agent_orchestration_runs.workspace_id
        AND m.user_id::text = current_setting('app.user_id', true)
        AND m.status = 'active'
    )
  )
  WITH CHECK (
    workspace_id::text = current_setting('app.workspace_id', true)
    AND EXISTS (
      SELECT 1 FROM public.workspace_members m
      WHERE m.workspace_id = agent_orchestration_runs.workspace_id
        AND m.user_id::text = current_setting('app.user_id', true)
        AND m.status = 'active'
    )
  );

GRANT SELECT ON public.workspace_members TO aiw_app;
GRANT SELECT, INSERT, UPDATE ON public.agent_orchestration_runs TO aiw_app;
REVOKE DELETE, TRUNCATE ON public.agent_orchestration_runs FROM aiw_app;

CREATE OR REPLACE FUNCTION public.guard_agent_orchestration_run_update()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF NEW.id IS DISTINCT FROM OLD.id
     OR NEW.workspace_id IS DISTINCT FROM OLD.workspace_id
     OR NEW.supervisor_agent_id IS DISTINCT FROM OLD.supervisor_agent_id
     OR NEW.conversation_id IS DISTINCT FROM OLD.conversation_id
     OR NEW.inbound_message_id IS DISTINCT FROM OLD.inbound_message_id
     OR NEW.message_hash IS DISTINCT FROM OLD.message_hash
     OR NEW.plan IS DISTINCT FROM OLD.plan
     OR NEW.started_at IS DISTINCT FROM OLD.started_at
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'Orchestration run identity and plan are immutable';
  END IF;

  IF OLD.status <> 'running' THEN
    RAISE EXCEPTION 'Terminal orchestration runs are immutable';
  END IF;

  IF NEW.status NOT IN ('running','completed','partial','failed') THEN
    RAISE EXCEPTION 'Unsupported orchestration run status';
  END IF;

  IF jsonb_typeof(NEW.results) <> 'array' OR jsonb_array_length(NEW.results) > 3 THEN
    RAISE EXCEPTION 'Orchestration run may contain at most three result entries';
  END IF;

  IF NEW.status = 'running' AND NEW.completed_at IS NOT NULL THEN
    RAISE EXCEPTION 'Running orchestration run cannot have completed_at';
  END IF;
  IF NEW.status <> 'running' AND NEW.completed_at IS NULL THEN
    RAISE EXCEPTION 'Terminal orchestration run requires completed_at';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS agent_orchestration_runs_update_guard
  ON public.agent_orchestration_runs;
CREATE TRIGGER agent_orchestration_runs_update_guard
BEFORE UPDATE ON public.agent_orchestration_runs
FOR EACH ROW
EXECUTE FUNCTION public.guard_agent_orchestration_run_update();

COMMIT;
