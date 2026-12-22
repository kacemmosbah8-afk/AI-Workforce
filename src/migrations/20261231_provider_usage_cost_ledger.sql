-- Append-only, tenant-isolated provider usage ledger.
-- Raw usage is recorded separately from subscription quota counters so provider
-- costs can be reconciled without confusing included allowances with actual COGS.
BEGIN;

CREATE TABLE IF NOT EXISTS public.provider_usage_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  agent_id uuid,
  provider text NOT NULL CHECK (provider ~ '^[a-z][a-z0-9_]{1,63}$'),
  service text NOT NULL CHECK (service ~ '^[a-z][a-z0-9_]{1,63}$'),
  metric_key text NOT NULL CHECK (metric_key ~ '^[a-z][a-z0-9_]{1,95}$'),
  quantity numeric(20,6) NOT NULL CHECK (quantity >= 0),
  unit text NOT NULL CHECK (length(unit) BETWEEN 1 AND 32),
  model text,
  input_tokens bigint CHECK (input_tokens IS NULL OR input_tokens >= 0),
  output_tokens bigint CHECK (output_tokens IS NULL OR output_tokens >= 0),
  provider_cost_amount numeric(18,8) CHECK (provider_cost_amount IS NULL OR provider_cost_amount >= 0),
  currency_code char(3),
  cost_source text NOT NULL DEFAULT 'unknown'
    CHECK (cost_source IN ('unknown','provider_reported','estimated','manual_import')),
  idempotency_key varchar(200) NOT NULL,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  occurred_at timestamptz NOT NULL DEFAULT now(),
  period_start date NOT NULL,
  period_end date NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT provider_usage_events_period_check CHECK (period_end > period_start),
  CONSTRAINT provider_usage_events_cost_currency_check
    CHECK ((provider_cost_amount IS NULL AND currency_code IS NULL AND cost_source='unknown')
        OR (provider_cost_amount IS NOT NULL AND currency_code ~ '^[A-Z]{3}$' AND cost_source <> 'unknown')),
  CONSTRAINT provider_usage_events_metadata_object_check CHECK (jsonb_typeof(metadata)='object'),
  CONSTRAINT provider_usage_events_idempotency_key UNIQUE(workspace_id,provider,idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_provider_usage_events_workspace_period
  ON public.provider_usage_events(workspace_id,period_start,provider,service);
CREATE INDEX IF NOT EXISTS idx_provider_usage_events_workspace_agent
  ON public.provider_usage_events(workspace_id,agent_id,occurred_at DESC)
  WHERE agent_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_provider_usage_events_unpriced
  ON public.provider_usage_events(provider,service,occurred_at)
  WHERE provider_cost_amount IS NULL;

ALTER TABLE public.provider_usage_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.provider_usage_events FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS provider_usage_events_workspace_access ON public.provider_usage_events;
CREATE POLICY provider_usage_events_workspace_access
  ON public.provider_usage_events
  USING (
    workspace_id::text=current_setting('app.workspace_id',true)
    AND EXISTS (
      SELECT 1 FROM public.workspace_members m
      WHERE m.workspace_id=provider_usage_events.workspace_id
        AND m.user_id::text=current_setting('app.user_id',true)
        AND m.status='active'
    )
  )
  WITH CHECK (
    workspace_id::text=current_setting('app.workspace_id',true)
    AND EXISTS (
      SELECT 1 FROM public.workspace_members m
      WHERE m.workspace_id=provider_usage_events.workspace_id
        AND m.user_id::text=current_setting('app.user_id',true)
        AND m.status='active'
    )
  );

GRANT SELECT,INSERT ON public.provider_usage_events TO aiw_app;
REVOKE UPDATE,DELETE,TRUNCATE ON public.provider_usage_events FROM aiw_app;


-- Retell call completion is the authoritative source for voice duration and
-- provider-reported call cost. Separate idempotency keys allow cost to arrive
-- after the first terminal-duration event without mutating ledger history.
CREATE OR REPLACE FUNCTION public.record_retell_provider_usage()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path=pg_catalog,public
AS $usage$
DECLARE
  v_occurred_at timestamptz := coalesce(NEW.ended_at,NEW.last_event_at,clock_timestamp());
  v_period_start date;
BEGIN
  IF NEW.provider <> 'retell'
     OR NEW.provider_call_id IS NULL
     OR NEW.status NOT IN ('completed','failed','no_answer','transferred') THEN
    RETURN NEW;
  END IF;

  v_period_start := date_trunc('month',v_occurred_at)::date;

  IF NEW.duration_seconds > 0 THEN
    INSERT INTO public.provider_usage_events
      (workspace_id,agent_id,provider,service,metric_key,quantity,unit,
       idempotency_key,metadata,occurred_at,period_start,period_end)
    VALUES
      (NEW.workspace_id,NEW.agent_id,'retell','voice','call_minutes',
       ceil(NEW.duration_seconds::numeric/60), 'minute',
       NEW.provider_call_id || ':minutes',
       jsonb_build_object('provider_call_id',NEW.provider_call_id),
       v_occurred_at,v_period_start,(v_period_start+interval '1 month')::date)
    ON CONFLICT(workspace_id,provider,idempotency_key) DO NOTHING;
  END IF;

  IF NEW.provider_cost_cents IS NOT NULL THEN
    INSERT INTO public.provider_usage_events
      (workspace_id,agent_id,provider,service,metric_key,quantity,unit,
       provider_cost_amount,currency_code,cost_source,idempotency_key,
       metadata,occurred_at,period_start,period_end)
    VALUES
      (NEW.workspace_id,NEW.agent_id,'retell','voice','provider_call_cost',
       1,'call',NEW.provider_cost_cents::numeric/100,'USD','provider_reported',
       NEW.provider_call_id || ':cost',
       jsonb_build_object('provider_call_id',NEW.provider_call_id,'provider_cost_cents',NEW.provider_cost_cents),
       v_occurred_at,v_period_start,(v_period_start+interval '1 month')::date)
    ON CONFLICT(workspace_id,provider,idempotency_key) DO NOTHING;
  END IF;

  RETURN NEW;
END;
$usage$;

REVOKE ALL ON FUNCTION public.record_retell_provider_usage() FROM PUBLIC;
DROP TRIGGER IF EXISTS voice_calls_provider_usage_ledger ON public.voice_calls;
CREATE TRIGGER voice_calls_provider_usage_ledger
  AFTER INSERT OR UPDATE OF status,duration_seconds,provider_cost_cents,last_event_at
  ON public.voice_calls
  FOR EACH ROW
  EXECUTE FUNCTION public.record_retell_provider_usage();

COMMIT;
