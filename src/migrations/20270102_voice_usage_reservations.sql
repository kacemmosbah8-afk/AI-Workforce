-- Reserve voice minutes atomically before creating a billable provider call.
-- This is an application migration only; it is not applied to Production by CI.
BEGIN;

CREATE TABLE IF NOT EXISTS public.voice_usage_reservations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  agent_id uuid NOT NULL,
  idempotency_key varchar(255) NOT NULL,
  provider_call_id text,
  reserved_minutes integer NOT NULL CHECK (reserved_minutes BETWEEN 1 AND 60),
  status text NOT NULL DEFAULT 'active'
    CHECK (status IN ('active','reconciled','released','needs_review')),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  reconciled_at timestamptz,
  CONSTRAINT voice_usage_reservations_workspace_idempotency
    UNIQUE(workspace_id,idempotency_key)
);

CREATE UNIQUE INDEX IF NOT EXISTS voice_usage_reservations_provider_call_unique
  ON public.voice_usage_reservations(provider_call_id)
  WHERE provider_call_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS voice_usage_reservations_active_workspace
  ON public.voice_usage_reservations(workspace_id,created_at)
  WHERE status='active';

ALTER TABLE public.voice_usage_reservations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.voice_usage_reservations FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS voice_usage_reservations_workspace_read ON public.voice_usage_reservations;
CREATE POLICY voice_usage_reservations_workspace_read
  ON public.voice_usage_reservations FOR SELECT
  USING (
    workspace_id::text=current_setting('app.workspace_id',true)
    AND EXISTS (
      SELECT 1 FROM public.workspace_members m
       WHERE m.workspace_id=voice_usage_reservations.workspace_id
         AND m.user_id::text=current_setting('app.user_id',true)
         AND m.status='active'
    )
  );

GRANT SELECT ON public.voice_usage_reservations TO aiw_app;
REVOKE INSERT,UPDATE,DELETE,TRUNCATE ON public.voice_usage_reservations FROM aiw_app;

CREATE OR REPLACE FUNCTION public.reserve_voice_call_minutes(
  p_workspace_id uuid,
  p_agent_id uuid,
  p_idempotency_key text,
  p_reserved_minutes integer DEFAULT 15
)
RETURNS TABLE(reservation_id uuid, reserved_minutes integer, reservation_status text)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path=pg_catalog,public
AS $reserve$
DECLARE
  v_existing public.voice_usage_reservations%ROWTYPE;
  v_limit integer;
  v_used numeric;
  v_period_start timestamptz := date_trunc('month',clock_timestamp());
  v_reservation_id uuid;
BEGIN
  IF p_workspace_id IS NULL
     OR p_workspace_id::text IS DISTINCT FROM current_setting('app.workspace_id',true)
     OR p_agent_id IS NULL
     OR p_idempotency_key IS NULL
     OR length(p_idempotency_key) NOT BETWEEN 5 AND 255
     OR p_reserved_minutes IS NULL OR p_reserved_minutes NOT BETWEEN 1 AND 60 THEN
    RAISE EXCEPTION 'Invalid voice usage reservation request';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended(p_workspace_id::text || ':quota:voice_minutes',0));

  SELECT * INTO v_existing
    FROM public.voice_usage_reservations r
   WHERE r.workspace_id=p_workspace_id AND r.idempotency_key=p_idempotency_key;
  IF FOUND THEN
    RETURN QUERY SELECT v_existing.id,v_existing.reserved_minutes,v_existing.status;
    RETURN;
  END IF;

  SELECT (p.limits->>'voice_minutes_per_month')::integer
    INTO v_limit
    FROM public.workspaces w
    JOIN public.plans p ON p.plan_key=w.plan_key AND p.is_active=true
   WHERE w.id=p_workspace_id AND w.deleted_at IS NULL
     AND coalesce((p.features->>'voice')::boolean,false)=true
   LIMIT 1;
  IF v_limit IS NULL OR v_limit < 0 THEN
    RAISE EXCEPTION 'Voice plan quota is not configured or voice is not enabled';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.agents a
     WHERE a.workspace_id=p_workspace_id AND a.id=p_agent_id AND a.deleted_at IS NULL
  ) THEN
    RAISE EXCEPTION 'Voice employee not found in workspace';
  END IF;

  SELECT
    coalesce((SELECT sum(u.quantity)
      FROM public.usage_records u
     WHERE u.workspace_id=p_workspace_id AND u.metric_key='voice_minutes'
       AND u.period_start=v_period_start
       AND u.period_end=v_period_start+interval '1 month'),0)
    +
    coalesce((SELECT sum(r.reserved_minutes)
      FROM public.voice_usage_reservations r
     WHERE r.workspace_id=p_workspace_id AND r.status='active'
       AND r.created_at>=v_period_start
       AND r.created_at<v_period_start+interval '1 month'),0)
    INTO v_used;

  IF v_used + p_reserved_minutes > v_limit THEN
    RAISE EXCEPTION 'Voice monthly usage limit reached'
      USING ERRCODE='P0001', DETAIL='voice_minutes_quota_exceeded';
  END IF;

  INSERT INTO public.voice_usage_reservations
    (workspace_id,agent_id,idempotency_key,reserved_minutes,status)
  VALUES (p_workspace_id,p_agent_id,p_idempotency_key,p_reserved_minutes,'active')
  RETURNING id INTO v_reservation_id;

  RETURN QUERY SELECT v_reservation_id,p_reserved_minutes,'active'::text;
END;
$reserve$;

CREATE OR REPLACE FUNCTION public.attach_voice_call_reservation(
  p_workspace_id uuid,
  p_idempotency_key text,
  p_provider_call_id text
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path=pg_catalog,public
AS $attach$
DECLARE
  v_rows integer;
BEGIN
  IF p_workspace_id IS NULL
     OR p_workspace_id::text IS DISTINCT FROM current_setting('app.workspace_id',true)
     OR p_idempotency_key IS NULL
     OR p_provider_call_id IS NULL OR length(p_provider_call_id) NOT BETWEEN 1 AND 256 THEN
    RAISE EXCEPTION 'Invalid voice reservation attachment';
  END IF;

  UPDATE public.voice_usage_reservations
     SET provider_call_id=p_provider_call_id,updated_at=clock_timestamp()
   WHERE workspace_id=p_workspace_id
     AND idempotency_key=p_idempotency_key
     AND status='active'
     AND (provider_call_id IS NULL OR provider_call_id=p_provider_call_id);
  GET DIAGNOSTICS v_rows=ROW_COUNT;
  IF v_rows=0 AND NOT EXISTS (
    SELECT 1 FROM public.voice_usage_reservations
     WHERE workspace_id=p_workspace_id AND idempotency_key=p_idempotency_key
       AND provider_call_id=p_provider_call_id
  ) THEN
    RAISE EXCEPTION 'Active voice reservation not found';
  END IF;
  RETURN true;
END;
$attach$;

CREATE OR REPLACE FUNCTION public.reconcile_voice_call_reservation(p_provider_call_id text)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path=pg_catalog,public
AS $reconcile$
DECLARE
  v_rows integer;
BEGIN
  IF p_provider_call_id IS NULL OR length(p_provider_call_id) NOT BETWEEN 1 AND 256 THEN
    RAISE EXCEPTION 'Invalid provider call ID';
  END IF;
  UPDATE public.voice_usage_reservations
     SET status='reconciled',reconciled_at=coalesce(reconciled_at,clock_timestamp()),
         updated_at=clock_timestamp()
   WHERE provider_call_id=p_provider_call_id AND status='active';
  GET DIAGNOSTICS v_rows=ROW_COUNT;
  RETURN v_rows > 0 OR EXISTS (
    SELECT 1 FROM public.voice_usage_reservations
     WHERE provider_call_id=p_provider_call_id AND status='reconciled'
  );
END;
$reconcile$;

REVOKE ALL ON FUNCTION public.reserve_voice_call_minutes(uuid,uuid,text,integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.attach_voice_call_reservation(uuid,text,text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.reconcile_voice_call_reservation(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.reserve_voice_call_minutes(uuid,uuid,text,integer) TO aiw_app;
GRANT EXECUTE ON FUNCTION public.attach_voice_call_reservation(uuid,text,text) TO aiw_app;
GRANT EXECUTE ON FUNCTION public.reconcile_voice_call_reservation(text) TO aiw_app;

COMMIT;
