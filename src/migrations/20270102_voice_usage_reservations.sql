-- Reserve voice minutes before creating an outbound call, then release the
-- reservation only after Retell's analyzed event has recorded actual usage.
BEGIN;

CREATE TABLE IF NOT EXISTS public.voice_usage_reservations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  agent_id uuid NOT NULL,
  idempotency_key text NOT NULL,
  provider_call_id text,
  reserved_minutes integer NOT NULL DEFAULT 15 CHECK (reserved_minutes BETWEEN 1 AND 60),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','reconciled','released')),
  period_start timestamptz NOT NULL DEFAULT date_trunc('month',now()),
  period_end timestamptz NOT NULL DEFAULT date_trunc('month',now())+interval '1 month',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(workspace_id,idempotency_key),
  UNIQUE(provider_call_id)
);

CREATE INDEX IF NOT EXISTS idx_voice_usage_reservations_active
  ON public.voice_usage_reservations(workspace_id,period_start,period_end)
  WHERE status='active';

ALTER TABLE public.voice_usage_reservations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.voice_usage_reservations FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS voice_usage_reservations_workspace_read ON public.voice_usage_reservations;
CREATE POLICY voice_usage_reservations_workspace_read ON public.voice_usage_reservations
  FOR SELECT USING (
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
  p_workspace_id uuid, p_agent_id uuid, p_idempotency_key text, p_reserved_minutes integer DEFAULT 15
) RETURNS TABLE(reservation_id uuid, already_reserved boolean)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,public
AS $reserve$
DECLARE
  v_limit integer;
  v_used numeric;
  v_reserved numeric;
  v_id uuid;
BEGIN
  IF p_idempotency_key IS NULL OR length(p_idempotency_key) NOT BETWEEN 5 AND 255
     OR p_reserved_minutes NOT BETWEEN 1 AND 60 THEN
    RAISE EXCEPTION 'Invalid voice usage reservation';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(p_workspace_id::text||':quota:voice_minutes',0));
  SELECT (p.limits->>'voice_minutes_per_month')::integer INTO v_limit
    FROM public.workspaces w JOIN public.plans p ON p.plan_key=w.plan_key AND p.is_active=true
   WHERE w.id=p_workspace_id AND w.deleted_at IS NULL AND coalesce((p.features->>'voice')::boolean,false)=true;
  IF v_limit IS NULL THEN RAISE EXCEPTION 'Voice plan entitlement is unavailable'; END IF;

  SELECT id INTO v_id FROM public.voice_usage_reservations
   WHERE workspace_id=p_workspace_id AND idempotency_key=p_idempotency_key;
  IF v_id IS NOT NULL THEN
    RETURN QUERY SELECT v_id,true;
    RETURN;
  END IF;

  SELECT coalesce(sum(quantity),0) INTO v_used FROM public.usage_records
   WHERE workspace_id=p_workspace_id AND metric_key='voice_minutes'
     AND period_start=date_trunc('month',now())
     AND period_end=date_trunc('month',now())+interval '1 month';
  SELECT coalesce(sum(reserved_minutes),0) INTO v_reserved FROM public.voice_usage_reservations
   WHERE workspace_id=p_workspace_id AND status='active'
     AND period_start=date_trunc('month',now())
     AND period_end=date_trunc('month',now())+interval '1 month';
  IF v_used+v_reserved+p_reserved_minutes>v_limit THEN
    RAISE EXCEPTION 'Voice minute quota would be exceeded' USING ERRCODE='P0001';
  END IF;

  INSERT INTO public.voice_usage_reservations(workspace_id,agent_id,idempotency_key,reserved_minutes)
  VALUES(p_workspace_id,p_agent_id,p_idempotency_key,p_reserved_minutes)
  RETURNING id INTO v_id;
  RETURN QUERY SELECT v_id,false;
END;
$reserve$;

CREATE OR REPLACE FUNCTION public.attach_voice_call_reservation(p_workspace_id uuid,p_idempotency_key text,p_provider_call_id text)
RETURNS boolean
LANGUAGE sql SECURITY DEFINER
SET search_path=pg_catalog,public
AS $attach$
  UPDATE public.voice_usage_reservations
     SET provider_call_id=p_provider_call_id,updated_at=now()
   WHERE workspace_id=p_workspace_id AND idempotency_key=p_idempotency_key
     AND status='active' AND (provider_call_id IS NULL OR provider_call_id=p_provider_call_id)
  RETURNING true
$attach$;

CREATE OR REPLACE FUNCTION public.reconcile_voice_call_reservation(p_provider_call_id text)
RETURNS boolean
LANGUAGE sql SECURITY DEFINER
SET search_path=pg_catalog,public
AS $reconcile$
  UPDATE public.voice_usage_reservations
     SET status='reconciled',updated_at=now()
   WHERE provider_call_id=p_provider_call_id AND status='active'
  RETURNING true
$reconcile$;

REVOKE ALL ON FUNCTION public.reserve_voice_call_minutes(uuid,uuid,text,integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.attach_voice_call_reservation(uuid,text,text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.reconcile_voice_call_reservation(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.reserve_voice_call_minutes(uuid,uuid,text,integer) TO aiw_app;
GRANT EXECUTE ON FUNCTION public.attach_voice_call_reservation(uuid,text,text) TO aiw_app;
GRANT EXECUTE ON FUNCTION public.reconcile_voice_call_reservation(text) TO aiw_app;

COMMIT;
