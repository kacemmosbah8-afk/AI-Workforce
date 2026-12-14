-- Durable, independently leased orchestration jobs.
-- This migration is review-only until explicitly approved for a target database.
BEGIN;

CREATE TABLE IF NOT EXISTS public.agent_orchestration_jobs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL,
  supervisor_agent_id uuid NOT NULL,
  conversation_id uuid,
  inbound_message_id text NOT NULL,
  message_hash text NOT NULL CHECK (message_hash ~ '^[0-9a-f]{64}$'),
  plan jsonb NOT NULL CHECK (jsonb_typeof(plan) = 'object'),
  results jsonb NOT NULL DEFAULT '[]'::jsonb
    CHECK (jsonb_typeof(results) = 'array' AND jsonb_array_length(results) <= 3),
  status text NOT NULL DEFAULT 'queued'
    CHECK (status IN ('queued','leased','cancel_requested','completed','partial','failed','cancelled')),
  attempt_count integer NOT NULL DEFAULT 0 CHECK (attempt_count BETWEEN 0 AND 5),
  max_attempts integer NOT NULL DEFAULT 3 CHECK (max_attempts BETWEEN 1 AND 5),
  available_at timestamptz NOT NULL DEFAULT now(),
  lease_token uuid,
  lease_expires_at timestamptz,
  heartbeat_at timestamptz,
  cancel_requested_at timestamptz,
  error_code text CHECK (error_code IS NULL OR error_code ~ '^[A-Z0-9_]{1,80}$'),
  started_at timestamptz,
  completed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT agent_orchestration_jobs_agent_fk
    FOREIGN KEY (workspace_id, supervisor_agent_id)
    REFERENCES public.agents(workspace_id, id) ON DELETE CASCADE,
  CONSTRAINT agent_orchestration_jobs_conversation_fk
    FOREIGN KEY (workspace_id, conversation_id)
    REFERENCES public.conversations(workspace_id, id) ON DELETE CASCADE,
  CONSTRAINT agent_orchestration_jobs_once
    UNIQUE (workspace_id, inbound_message_id),
  CONSTRAINT agent_orchestration_jobs_lease_check CHECK (
    (status IN ('leased','cancel_requested') AND lease_token IS NOT NULL AND lease_expires_at IS NOT NULL)
    OR (status NOT IN ('leased','cancel_requested') AND lease_token IS NULL AND lease_expires_at IS NULL)
  ),
  CONSTRAINT agent_orchestration_jobs_terminal_check CHECK (
    (status IN ('completed','partial','failed','cancelled') AND completed_at IS NOT NULL)
    OR (status NOT IN ('completed','partial','failed','cancelled') AND completed_at IS NULL)
  )
);

CREATE INDEX IF NOT EXISTS idx_agent_orchestration_jobs_due
  ON public.agent_orchestration_jobs(status, available_at, created_at)
  WHERE status IN ('queued','leased','cancel_requested');
CREATE INDEX IF NOT EXISTS idx_agent_orchestration_jobs_workspace
  ON public.agent_orchestration_jobs(workspace_id, created_at DESC);

ALTER TABLE public.agent_orchestration_jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.agent_orchestration_jobs FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS agent_orchestration_jobs_workspace_access
  ON public.agent_orchestration_jobs;
CREATE POLICY agent_orchestration_jobs_workspace_access
  ON public.agent_orchestration_jobs
  USING (
    workspace_id::text = current_setting('app.workspace_id', true)
    AND EXISTS (
      SELECT 1 FROM public.workspace_members m
       WHERE m.workspace_id = agent_orchestration_jobs.workspace_id
         AND m.user_id::text = current_setting('app.user_id', true)
         AND m.status = 'active'
    )
  )
  WITH CHECK (
    workspace_id::text = current_setting('app.workspace_id', true)
    AND EXISTS (
      SELECT 1 FROM public.workspace_members m
       WHERE m.workspace_id = agent_orchestration_jobs.workspace_id
         AND m.user_id::text = current_setting('app.user_id', true)
         AND m.status = 'active'
    )
  );

GRANT SELECT ON public.workspace_members TO aiw_app;
GRANT SELECT, INSERT, UPDATE ON public.agent_orchestration_jobs TO aiw_app;
REVOKE DELETE, TRUNCATE ON public.agent_orchestration_jobs FROM aiw_app;

CREATE OR REPLACE FUNCTION public.guard_agent_orchestration_job_update()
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
     OR NEW.max_attempts IS DISTINCT FROM OLD.max_attempts
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'Orchestration job identity and plan are immutable';
  END IF;
  IF OLD.status IN ('completed','partial','failed','cancelled') THEN
    RAISE EXCEPTION 'Terminal orchestration jobs are immutable';
  END IF;
  IF NEW.attempt_count < OLD.attempt_count OR NEW.attempt_count > NEW.max_attempts THEN
    RAISE EXCEPTION 'Invalid orchestration job attempt count';
  END IF;
  IF NEW.status = 'cancel_requested' AND NEW.cancel_requested_at IS NULL THEN
    RAISE EXCEPTION 'Cancellation request timestamp is required';
  END IF;
  IF NEW.status = 'cancelled' AND OLD.status <> 'cancel_requested' THEN
    RAISE EXCEPTION 'Only a cancellation-requested job may become cancelled';
  END IF;
  IF NEW.status IN ('completed','partial','failed','cancelled') AND NEW.completed_at IS NULL THEN
    RAISE EXCEPTION 'Terminal orchestration job requires completed_at';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS agent_orchestration_jobs_update_guard
  ON public.agent_orchestration_jobs;
CREATE TRIGGER agent_orchestration_jobs_update_guard
BEFORE UPDATE ON public.agent_orchestration_jobs
FOR EACH ROW EXECUTE FUNCTION public.guard_agent_orchestration_job_update();

-- Claims work in a short transaction. The worker receives only message identity,
-- not message plaintext; it must re-read the tenant-scoped inbound message.
CREATE OR REPLACE FUNCTION public.claim_agent_orchestration_jobs(
  p_worker_id uuid,
  p_limit integer DEFAULT 2,
  p_lease_seconds integer DEFAULT 60
)
RETURNS TABLE(
  job_id uuid, workspace_id uuid, supervisor_agent_id uuid,
  conversation_id uuid, inbound_message_id text, message_hash text,
  plan jsonb, lease_token uuid, attempt_count integer, cancel_requested boolean,
  actor_user_id uuid
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  UPDATE public.agent_orchestration_jobs AS job
     SET status = CASE WHEN status = 'cancel_requested' THEN 'cancelled' ELSE 'failed' END,
         error_code = CASE WHEN status = 'cancel_requested' THEN 'CANCELLED_AFTER_LEASE_EXPIRY' ELSE 'LEASE_EXPIRED_MAX_ATTEMPTS' END,
         lease_token = NULL, lease_expires_at = NULL,
         completed_at = clock_timestamp(), updated_at = clock_timestamp()
   WHERE job.status IN ('leased','cancel_requested')
     AND job.lease_expires_at <= clock_timestamp()
     AND job.attempt_count >= job.max_attempts;

  RETURN QUERY
  WITH due AS (
    SELECT j.id
      FROM public.agent_orchestration_jobs j
     WHERE j.attempt_count < j.max_attempts
       AND (
         (j.status = 'queued' AND j.available_at <= clock_timestamp())
         OR (j.status = 'leased' AND j.lease_expires_at <= clock_timestamp())
         OR (j.status = 'cancel_requested' AND j.lease_expires_at <= clock_timestamp())
       )
     ORDER BY j.available_at, j.created_at, j.id
     FOR UPDATE SKIP LOCKED
     LIMIT greatest(1, least(coalesce(p_limit, 2), 10))
  ), claimed AS (
    UPDATE public.agent_orchestration_jobs j
       SET status = CASE WHEN j.status = 'cancel_requested' THEN 'cancel_requested' ELSE 'leased' END,
           attempt_count = j.attempt_count + 1,
           lease_token = gen_random_uuid(),
           lease_expires_at = clock_timestamp() + make_interval(secs => greatest(15, least(coalesce(p_lease_seconds,60),120))),
           heartbeat_at = clock_timestamp(),
           started_at = coalesce(j.started_at, clock_timestamp()),
           updated_at = clock_timestamp()
      FROM due
     WHERE j.id = due.id
    RETURNING j.*
  )
  SELECT c.id,c.workspace_id,c.supervisor_agent_id,c.conversation_id,
         c.inbound_message_id,c.message_hash,c.plan,c.lease_token,
         c.attempt_count,(c.status = 'cancel_requested'),
         (SELECT m.user_id FROM public.workspace_members m
           WHERE m.workspace_id=c.workspace_id AND m.status='active'
           ORDER BY CASE m.role WHEN 'owner' THEN 0 WHEN 'admin' THEN 1 ELSE 2 END, m.user_id
           LIMIT 1)
    FROM claimed c;
END;
$$;

CREATE OR REPLACE FUNCTION public.heartbeat_agent_orchestration_job(
  p_job_id uuid, p_lease_token uuid, p_lease_seconds integer DEFAULT 60
)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE current_status text;
BEGIN
  UPDATE public.agent_orchestration_jobs
     SET heartbeat_at = clock_timestamp(),
         lease_expires_at = clock_timestamp() + make_interval(secs => greatest(15, least(coalesce(p_lease_seconds,60),120))),
         updated_at = clock_timestamp()
   WHERE id = p_job_id AND lease_token = p_lease_token
     AND lease_expires_at > clock_timestamp()
     AND status IN ('leased','cancel_requested')
  RETURNING status INTO current_status;
  RETURN coalesce(current_status,'lease_lost');
END;
$$;

CREATE OR REPLACE FUNCTION public.finish_agent_orchestration_job(
  p_job_id uuid, p_lease_token uuid, p_status text,
  p_results jsonb DEFAULT '[]'::jsonb, p_error_code text DEFAULT NULL
)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE final_status text;
BEGIN
  IF p_status NOT IN ('completed','partial','failed','cancelled') THEN
    RAISE EXCEPTION 'Unsupported terminal orchestration status';
  END IF;
  IF jsonb_typeof(p_results) <> 'array' OR jsonb_array_length(p_results) > 3 THEN
    RAISE EXCEPTION 'Orchestration results must be an array of at most three entries';
  END IF;
  UPDATE public.agent_orchestration_jobs
     SET status = CASE
           WHEN status = 'cancel_requested' THEN 'cancelled'
           WHEN p_status = 'cancelled' THEN 'failed'
           ELSE p_status
         END,
         results = p_results,
         error_code = CASE WHEN status = 'cancel_requested' THEN 'CANCELLED_BY_OPERATOR' ELSE p_error_code END,
         lease_token = NULL, lease_expires_at = NULL,
         completed_at = clock_timestamp(), updated_at = clock_timestamp()
   WHERE id = p_job_id AND lease_token = p_lease_token
     AND lease_expires_at > clock_timestamp()
     AND status IN ('leased','cancel_requested')
  RETURNING status INTO final_status;
  RETURN coalesce(final_status,'lease_lost');
END;
$$;

REVOKE ALL ON FUNCTION public.guard_agent_orchestration_job_update() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.claim_agent_orchestration_jobs(uuid,integer,integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.heartbeat_agent_orchestration_job(uuid,uuid,integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.finish_agent_orchestration_job(uuid,uuid,text,jsonb,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.claim_agent_orchestration_jobs(uuid,integer,integer) TO aiw_app;
GRANT EXECUTE ON FUNCTION public.heartbeat_agent_orchestration_job(uuid,uuid,integer) TO aiw_app;
GRANT EXECUTE ON FUNCTION public.finish_agent_orchestration_job(uuid,uuid,text,jsonb,text) TO aiw_app;

COMMIT;
