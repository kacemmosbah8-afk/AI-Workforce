-- AI Workforce: tenant-scoped, immutable, one-time approvals for AI Employee actions.
-- This migration is safe to re-run on the dedicated non-production branches.
-- Production rollout requires a separate reviewed migration and explicit release approval.

BEGIN;

CREATE TABLE IF NOT EXISTS public.agent_tool_approvals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL,
  agent_id uuid NOT NULL,
  tool_key text NOT NULL CHECK (tool_key IN (
    'crm.contact.update',
    'orders.create',
    'appointments.book',
    'tasks.create',
    'conversations.handoff'
  )),
  input_hash text NOT NULL CHECK (input_hash ~ '^[0-9a-f]{64}$'),
  input_payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  request_key text NOT NULL CHECK (length(btrim(request_key)) BETWEEN 8 AND 128),
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending','approved','rejected','consumed','expired')),
  requested_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  approved_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  rejected_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  expires_at timestamptz NOT NULL DEFAULT (now() + interval '15 minutes'),
  approved_at timestamptz,
  rejected_at timestamptz,
  consumed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT agent_tool_approvals_agent_fk
    FOREIGN KEY (workspace_id, agent_id)
    REFERENCES public.agents(workspace_id, id) ON DELETE CASCADE,
  CONSTRAINT agent_tool_approvals_workspace_id_id_key UNIQUE (workspace_id, id),
  CONSTRAINT agent_tool_approvals_request_key_key UNIQUE (workspace_id, agent_id, request_key),
  CONSTRAINT agent_tool_approvals_payload_object_check
    CHECK (jsonb_typeof(input_payload) = 'object'),
  CONSTRAINT agent_tool_approvals_approval_state_check CHECK (
    (status <> 'approved' OR (approved_by IS NOT NULL AND approved_at IS NOT NULL))
    AND (status <> 'rejected' OR (rejected_by IS NOT NULL AND rejected_at IS NOT NULL))
    AND (status <> 'consumed' OR consumed_at IS NOT NULL)
  )
);

-- Upgrade an earlier non-production version without losing existing requests.
ALTER TABLE public.agent_tool_approvals
  ADD COLUMN IF NOT EXISTS input_payload jsonb NOT NULL DEFAULT '{}'::jsonb;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'agent_tool_approvals_input_hash_check'
      AND conrelid = 'public.agent_tool_approvals'::regclass
  ) THEN
    ALTER TABLE public.agent_tool_approvals
      ADD CONSTRAINT agent_tool_approvals_input_hash_check
      CHECK (input_hash ~ '^[0-9a-f]{64}$');
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'agent_tool_approvals_input_payload_check'
      AND conrelid = 'public.agent_tool_approvals'::regclass
  ) THEN
    ALTER TABLE public.agent_tool_approvals
      ADD CONSTRAINT agent_tool_approvals_input_payload_check
      CHECK (jsonb_typeof(input_payload) = 'object');
  END IF;
END;
$$;

CREATE INDEX IF NOT EXISTS idx_agent_tool_approvals_inbox
  ON public.agent_tool_approvals (workspace_id, agent_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_agent_tool_approvals_expiry
  ON public.agent_tool_approvals (expires_at)
  WHERE status IN ('pending', 'approved');

ALTER TABLE public.agent_tool_approvals ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.agent_tool_approvals FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS agent_tool_approvals_tenant_access
  ON public.agent_tool_approvals;
CREATE POLICY agent_tool_approvals_tenant_access
  ON public.agent_tool_approvals
  USING (
    workspace_id::text = current_setting('app.workspace_id', true)
    AND EXISTS (
      SELECT 1 FROM public.workspace_members m
      WHERE m.workspace_id = agent_tool_approvals.workspace_id
        AND m.user_id::text = current_setting('app.user_id', true)
        AND m.status = 'active'
    )
  )
  WITH CHECK (
    workspace_id::text = current_setting('app.workspace_id', true)
    AND EXISTS (
      SELECT 1 FROM public.workspace_members m
      WHERE m.workspace_id = agent_tool_approvals.workspace_id
        AND m.user_id::text = current_setting('app.user_id', true)
        AND m.status = 'active'
    )
  );

GRANT SELECT, INSERT ON public.agent_tool_approvals TO aiw_app;
REVOKE UPDATE, DELETE, TRUNCATE ON public.agent_tool_approvals FROM aiw_app;

-- Only the member who approved the exact request may consume it, and only once.
CREATE OR REPLACE FUNCTION public.consume_agent_tool_approval(
  p_approval_id uuid,
  p_workspace_id uuid,
  p_agent_id uuid,
  p_tool_key text,
  p_input_hash text
) RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  consumed_id uuid;
  actor_id uuid;
BEGIN
  actor_id := NULLIF(current_setting('app.user_id', true), '')::uuid;
  IF actor_id IS NULL
     OR p_workspace_id::text IS DISTINCT FROM current_setting('app.workspace_id', true)
     OR NOT EXISTS (
       SELECT 1 FROM public.workspace_members m
       WHERE m.workspace_id = p_workspace_id
         AND m.user_id = actor_id
         AND m.status = 'active'
     ) THEN
    RETURN false;
  END IF;

  UPDATE public.agent_tool_approvals a
     SET status = 'consumed',
         consumed_at = clock_timestamp()
   WHERE a.id = p_approval_id
     AND a.workspace_id = p_workspace_id
     AND a.agent_id = p_agent_id
     AND a.tool_key = p_tool_key
     AND a.input_hash = p_input_hash
     AND a.status = 'approved'
     AND a.expires_at > clock_timestamp()
     AND a.approved_by = actor_id
     AND EXISTS (
       SELECT 1 FROM public.workspace_members m
       WHERE m.workspace_id = a.workspace_id
         AND m.user_id = a.approved_by
         AND m.status = 'active'
         AND m.role IN ('owner', 'admin')
     )
   RETURNING a.id INTO consumed_id;

  RETURN consumed_id IS NOT NULL;
END;
$$;

CREATE OR REPLACE FUNCTION public.guard_agent_tool_approval_transition()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF NEW.id IS DISTINCT FROM OLD.id
     OR NEW.workspace_id IS DISTINCT FROM OLD.workspace_id
     OR NEW.agent_id IS DISTINCT FROM OLD.agent_id
     OR NEW.tool_key IS DISTINCT FROM OLD.tool_key
     OR NEW.input_hash IS DISTINCT FROM OLD.input_hash
     OR NEW.input_payload IS DISTINCT FROM OLD.input_payload
     OR NEW.request_key IS DISTINCT FROM OLD.request_key
     OR NEW.requested_by IS DISTINCT FROM OLD.requested_by
     OR NEW.expires_at IS DISTINCT FROM OLD.expires_at
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'Tool approval request identity is immutable';
  END IF;

  IF OLD.status = 'pending' AND NEW.status = 'approved' THEN
    IF NEW.approved_by IS NULL OR NEW.approved_at IS NULL
       OR NEW.rejected_by IS DISTINCT FROM OLD.rejected_by
       OR NEW.rejected_at IS DISTINCT FROM OLD.rejected_at
       OR NEW.consumed_at IS DISTINCT FROM OLD.consumed_at THEN
      RAISE EXCEPTION 'Invalid approval transition';
    END IF;
  ELSIF OLD.status = 'pending' AND NEW.status = 'rejected' THEN
    IF NEW.rejected_by IS NULL OR NEW.rejected_at IS NULL
       OR NEW.approved_by IS DISTINCT FROM OLD.approved_by
       OR NEW.approved_at IS DISTINCT FROM OLD.approved_at
       OR NEW.consumed_at IS DISTINCT FROM OLD.consumed_at THEN
      RAISE EXCEPTION 'Invalid rejection transition';
    END IF;
  ELSIF OLD.status = 'approved' AND NEW.status = 'consumed' THEN
    IF NEW.consumed_at IS NULL
       OR NEW.approved_by IS DISTINCT FROM OLD.approved_by
       OR NEW.approved_at IS DISTINCT FROM OLD.approved_at
       OR NEW.rejected_by IS DISTINCT FROM OLD.rejected_by
       OR NEW.rejected_at IS DISTINCT FROM OLD.rejected_at THEN
      RAISE EXCEPTION 'Invalid consumption transition';
    END IF;
  ELSE
    RAISE EXCEPTION 'Unsupported tool approval status transition: % -> %', OLD.status, NEW.status;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS agent_tool_approvals_transition_guard
  ON public.agent_tool_approvals;
CREATE TRIGGER agent_tool_approvals_transition_guard
BEFORE UPDATE ON public.agent_tool_approvals
FOR EACH ROW
EXECUTE FUNCTION public.guard_agent_tool_approval_transition();

CREATE OR REPLACE FUNCTION public.decide_agent_tool_approval(
  p_approval_id uuid,
  p_workspace_id uuid,
  p_agent_id uuid,
  p_action text
) RETURNS TABLE (
  id uuid,
  status text,
  approved_at timestamptz,
  rejected_at timestamptz,
  expires_at timestamptz
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  actor_id uuid;
BEGIN
  actor_id := NULLIF(current_setting('app.user_id', true), '')::uuid;
  IF actor_id IS NULL
     OR p_workspace_id::text IS DISTINCT FROM current_setting('app.workspace_id', true)
     OR p_action NOT IN ('approve', 'reject')
     OR NOT EXISTS (
       SELECT 1 FROM public.workspace_members m
       WHERE m.workspace_id = p_workspace_id
         AND m.user_id = actor_id
         AND m.status = 'active'
         AND m.role IN ('owner', 'admin')
     ) THEN
    RETURN;
  END IF;

  IF p_action = 'approve' THEN
    RETURN QUERY
      UPDATE public.agent_tool_approvals a
         SET status = 'approved',
             approved_by = actor_id,
             approved_at = clock_timestamp()
       WHERE a.id = p_approval_id
         AND a.workspace_id = p_workspace_id
         AND a.agent_id = p_agent_id
         AND a.status = 'pending'
         AND a.expires_at > clock_timestamp()
       RETURNING a.id, a.status, a.approved_at, a.rejected_at, a.expires_at;
  ELSE
    RETURN QUERY
      UPDATE public.agent_tool_approvals a
         SET status = 'rejected',
             rejected_by = actor_id,
             rejected_at = clock_timestamp()
       WHERE a.id = p_approval_id
         AND a.workspace_id = p_workspace_id
         AND a.agent_id = p_agent_id
         AND a.status = 'pending'
         AND a.expires_at > clock_timestamp()
       RETURNING a.id, a.status, a.approved_at, a.rejected_at, a.expires_at;
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.decide_agent_tool_approval(uuid, uuid, uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.decide_agent_tool_approval(uuid, uuid, uuid, text) TO aiw_app;
REVOKE ALL ON FUNCTION public.consume_agent_tool_approval(uuid, uuid, uuid, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.consume_agent_tool_approval(uuid, uuid, uuid, text, text) TO aiw_app;

COMMIT;
