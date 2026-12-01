-- Retell voice-call lifecycle, idempotent webhook ingestion and usage metering.
BEGIN;

ALTER TABLE public.voice_calls
  ADD COLUMN IF NOT EXISTS transcript_object jsonb,
  ADD COLUMN IF NOT EXISTS call_analysis jsonb,
  ADD COLUMN IF NOT EXISTS provider_cost_cents bigint,
  ADD COLUMN IF NOT EXISTS last_event_at timestamptz;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conrelid='public.voice_calls'::regclass
       AND conname='voice_calls_provider_cost_nonnegative'
  ) THEN
    ALTER TABLE public.voice_calls
      ADD CONSTRAINT voice_calls_provider_cost_nonnegative
      CHECK (provider_cost_cents IS NULL OR provider_cost_cents >= 0) NOT VALID;
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS public.voice_call_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  provider text NOT NULL,
  provider_call_id text NOT NULL,
  event_type text NOT NULL CHECK (event_type IN ('call_started','call_ended','call_analyzed')),
  received_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT voice_call_events_once UNIQUE(provider,provider_call_id,event_type)
);

ALTER TABLE public.voice_call_events
  DROP CONSTRAINT IF EXISTS voice_call_events_event_type_check;
ALTER TABLE public.voice_call_events
  ADD CONSTRAINT voice_call_events_event_type_check
  CHECK (event_type IN ('call_inbound','call_started','call_ended','call_analyzed'));

CREATE INDEX IF NOT EXISTS idx_voice_call_events_workspace_received
  ON public.voice_call_events(workspace_id,received_at DESC);

REVOKE ALL ON public.voice_call_events FROM PUBLIC, aiw_app;
GRANT SELECT ON public.voice_call_events TO aiw_app;

CREATE OR REPLACE FUNCTION public.ingest_retell_call_event(p_payload jsonb)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path=pg_catalog,public
AS $voice$
DECLARE
  v_event text := p_payload->>'event';
  v_call jsonb := p_payload->'call';
  v_call_id text := p_payload#>>'{call,call_id}';
  v_retell_agent_id text := p_payload#>>'{call,agent_id}';
  v_workspace_id uuid;
  v_agent_id uuid;
  v_from text := p_payload#>>'{call,from_number}';
  v_to text := p_payload#>>'{call,to_number}';
  v_platform_number text;
  v_direction text;
  v_status text;
  v_started_at timestamptz;
  v_ended_at timestamptz;
  v_duration integer := 0;
  v_summary text;
  v_sentiment text;
  v_outcome text;
  v_analysis jsonb;
  v_transcript text;
  v_transcript_object jsonb;
  v_cost bigint;
  v_inserted uuid;
  v_mapping_count integer;
BEGIN
  IF jsonb_typeof(p_payload) <> 'object'
     OR jsonb_typeof(v_call) <> 'object'
     OR v_event NOT IN ('call_started','call_ended','call_analyzed')
     OR v_call_id IS NULL OR length(v_call_id) NOT BETWEEN 1 AND 256
     OR v_retell_agent_id IS NULL THEN
    RAISE EXCEPTION 'Invalid Retell call event';
  END IF;

  SELECT count(*)::integer INTO v_mapping_count
    FROM public.agents a
   WHERE a.settings->>'retell_agent_id'=v_retell_agent_id
     AND a.deleted_at IS NULL;
  IF v_mapping_count <> 1 THEN
    RAISE EXCEPTION 'Retell agent mapping is missing or ambiguous';
  END IF;
  SELECT a.workspace_id,a.id,a.settings->>'retell_from_number'
    INTO v_workspace_id,v_agent_id,v_platform_number
    FROM public.agents a
   WHERE a.settings->>'retell_agent_id'=v_retell_agent_id
     AND a.deleted_at IS NULL
   LIMIT 1;

  IF v_call->>'direction' IN ('inbound','outbound') THEN
    v_direction := v_call->>'direction';
  ELSIF v_platform_number IS NOT NULL AND v_from=v_platform_number THEN
    v_direction := 'outbound';
  ELSE
    v_direction := 'inbound';
  END IF;

  v_analysis := CASE WHEN jsonb_typeof(v_call->'call_analysis')='object' THEN v_call->'call_analysis' ELSE '{}'::jsonb END;
  v_summary := NULLIF(v_analysis->>'call_summary','');
  v_sentiment := NULLIF(v_analysis->>'user_sentiment','');
  v_outcome := CASE
    WHEN jsonb_typeof(v_analysis->'call_successful')='boolean'
      THEN CASE WHEN (v_analysis->>'call_successful')::boolean THEN 'successful' ELSE 'unsuccessful' END
    ELSE NULL
  END;
  v_transcript := NULLIF(v_call->>'transcript','');
  v_transcript_object := CASE
    WHEN jsonb_typeof(v_call->'transcript_object') IN ('array','object') THEN v_call->'transcript_object'
    ELSE NULL
  END;

  IF coalesce(v_call->>'start_timestamp','') ~ '^[0-9]{10,16}$' THEN
    v_started_at := to_timestamp((v_call->>'start_timestamp')::numeric/1000);
  END IF;
  IF coalesce(v_call->>'end_timestamp','') ~ '^[0-9]{10,16}$' THEN
    v_ended_at := to_timestamp((v_call->>'end_timestamp')::numeric/1000);
  END IF;
  IF coalesce(v_call->>'duration_ms','') ~ '^[0-9]+$' THEN
    v_duration := greatest(0,least(86400,ceil((v_call->>'duration_ms')::numeric/1000)::integer));
  ELSIF v_started_at IS NOT NULL AND v_ended_at IS NOT NULL THEN
    v_duration := greatest(0,least(86400,extract(epoch from (v_ended_at-v_started_at))::integer));
  END IF;
  IF coalesce(v_call->>'call_cost','') ~ '^[0-9]+$' THEN
    v_cost := (v_call->>'call_cost')::bigint;
  END IF;

  v_status := CASE
    WHEN v_event='call_started' THEN 'in_progress'
    WHEN v_call->>'call_status' IN ('error','failed') THEN 'failed'
    WHEN v_call->>'call_status' IN ('no_answer','busy') THEN 'no_answer'
    WHEN v_call->>'call_status'='transferred' THEN 'transferred'
    WHEN v_event IN ('call_ended','call_analyzed') THEN 'completed'
    ELSE 'in_progress'
  END;

  INSERT INTO public.voice_call_events(workspace_id,provider,provider_call_id,event_type)
  VALUES(v_workspace_id,'retell',v_call_id,v_event)
  ON CONFLICT(provider,provider_call_id,event_type) DO NOTHING
  RETURNING id INTO v_inserted;
  IF v_inserted IS NULL THEN
    RETURN true;
  END IF;

  INSERT INTO public.voice_calls
    (workspace_id,agent_id,provider,provider_call_id,direction,from_number,to_number,status,
     started_at,ended_at,duration_seconds,transcript,summary,sentiment,recording_url,outcome,
     metadata,transcript_object,call_analysis,provider_cost_cents,last_event_at)
  VALUES
    (v_workspace_id,v_agent_id,'retell',v_call_id,v_direction,v_from,v_to,v_status,
     coalesce(v_started_at,CASE WHEN v_event='call_started' THEN clock_timestamp() END),
     v_ended_at,v_duration,v_transcript,v_summary,v_sentiment,
     NULLIF(v_call->>'recording_url',''),v_outcome,
     jsonb_build_object('retell_agent_id',v_retell_agent_id,'provider_call_status',v_call->>'call_status'),
     v_transcript_object,v_analysis,v_cost,clock_timestamp())
  ON CONFLICT(provider,provider_call_id) WHERE provider_call_id IS NOT NULL
  DO UPDATE SET
    agent_id=excluded.agent_id,
    direction=excluded.direction,
    from_number=coalesce(excluded.from_number,voice_calls.from_number),
    to_number=coalesce(excluded.to_number,voice_calls.to_number),
    status=CASE WHEN voice_calls.status IN ('completed','failed','no_answer','transferred')
                THEN voice_calls.status ELSE excluded.status END,
    started_at=coalesce(voice_calls.started_at,excluded.started_at),
    ended_at=coalesce(excluded.ended_at,voice_calls.ended_at),
    duration_seconds=greatest(voice_calls.duration_seconds,excluded.duration_seconds),
    transcript=coalesce(excluded.transcript,voice_calls.transcript),
    summary=coalesce(excluded.summary,voice_calls.summary),
    sentiment=coalesce(excluded.sentiment,voice_calls.sentiment),
    recording_url=coalesce(excluded.recording_url,voice_calls.recording_url),
    outcome=coalesce(excluded.outcome,voice_calls.outcome),
    metadata=voice_calls.metadata || excluded.metadata,
    transcript_object=coalesce(excluded.transcript_object,voice_calls.transcript_object),
    call_analysis=coalesce(excluded.call_analysis,voice_calls.call_analysis),
    provider_cost_cents=coalesce(excluded.provider_cost_cents,voice_calls.provider_cost_cents),
    last_event_at=clock_timestamp();

  IF v_event='call_analyzed' AND v_duration>0 THEN
    INSERT INTO public.usage_records
      (workspace_id,agent_id,metric_key,quantity,unit,period_start,period_end,metadata)
    VALUES
      (v_workspace_id,v_agent_id,'voice_minutes',ceil(v_duration::numeric/60)::bigint,'minute',
       date_trunc('month',clock_timestamp()),
       date_trunc('month',clock_timestamp())+interval '1 month',
       jsonb_build_object('provider','retell','provider_call_id',v_call_id));
  END IF;

  RETURN true;
END;
$voice$;

REVOKE ALL ON FUNCTION public.ingest_retell_call_event(jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.ingest_retell_call_event(jsonb) TO aiw_app;


-- Resolve inbound numbers to exactly one entitled tenant employee. Unknown or
-- ambiguous numbers are rejected rather than falling back to another tenant's agent.
CREATE OR REPLACE FUNCTION public.resolve_retell_inbound_call(p_payload jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path=pg_catalog,public
AS $inbound$
DECLARE
  v_event text := p_payload->>'event';
  v_call jsonb := p_payload->'call_inbound';
  v_call_id text := p_payload#>>'{call_inbound,call_id}';
  v_from text := p_payload#>>'{call_inbound,from_number}';
  v_to text := p_payload#>>'{call_inbound,to_number}';
  v_mapping_count integer;
  v_workspace_id uuid;
  v_agent_id uuid;
  v_retell_agent_id text;
  v_workspace_name text;
  v_contact_id uuid;
  v_contact_name text;
  v_inserted uuid;
BEGIN
  IF v_event IS DISTINCT FROM 'call_inbound'
     OR jsonb_typeof(v_call) IS DISTINCT FROM 'object'
     OR v_call_id IS NULL OR length(v_call_id) NOT BETWEEN 1 AND 256
     OR v_from IS NULL OR v_from !~ '^[+][1-9][0-9]{7,14}$'
     OR v_to IS NULL OR v_to !~ '^[+][1-9][0-9]{7,14}$' THEN
    RAISE EXCEPTION 'Invalid Retell inbound call payload';
  END IF;

  SELECT count(*)::integer INTO v_mapping_count
    FROM public.agents a
    JOIN public.workspaces w ON w.id=a.workspace_id AND w.deleted_at IS NULL
    JOIN public.plans p ON p.plan_key=w.plan_key AND p.is_active=true
   WHERE a.settings->>'retell_from_number'=v_to
     AND a.deleted_at IS NULL
     AND nullif(a.settings->>'retell_agent_id','') IS NOT NULL
     AND coalesce((p.features->>'voice')::boolean,false)=true;

  IF v_mapping_count <> 1 THEN
    RETURN jsonb_build_object('call_inbound',jsonb_build_object('reject',true));
  END IF;

  SELECT a.workspace_id,a.id,a.settings->>'retell_agent_id',w.name
    INTO v_workspace_id,v_agent_id,v_retell_agent_id,v_workspace_name
    FROM public.agents a
    JOIN public.workspaces w ON w.id=a.workspace_id AND w.deleted_at IS NULL
    JOIN public.plans p ON p.plan_key=w.plan_key AND p.is_active=true
   WHERE a.settings->>'retell_from_number'=v_to
     AND a.deleted_at IS NULL
     AND nullif(a.settings->>'retell_agent_id','') IS NOT NULL
     AND coalesce((p.features->>'voice')::boolean,false)=true
   LIMIT 1;

  SELECT c.id,c.name INTO v_contact_id,v_contact_name
    FROM public.contacts c
   WHERE c.workspace_id=v_workspace_id AND c.phone=v_from
   ORDER BY c.updated_at DESC,c.id
   LIMIT 1;

  INSERT INTO public.voice_call_events(workspace_id,provider,provider_call_id,event_type)
  VALUES(v_workspace_id,'retell',v_call_id,'call_inbound')
  ON CONFLICT(provider,provider_call_id,event_type) DO NOTHING
  RETURNING id INTO v_inserted;
  IF v_inserted IS NULL AND NOT EXISTS (
    SELECT 1 FROM public.voice_calls vc
     WHERE vc.provider='retell' AND vc.provider_call_id=v_call_id
       AND vc.workspace_id=v_workspace_id AND vc.agent_id=v_agent_id
  ) THEN
    RETURN jsonb_build_object('call_inbound',jsonb_build_object('reject',true));
  END IF;

  INSERT INTO public.voice_calls
    (workspace_id,agent_id,contact_id,provider,provider_call_id,direction,
     from_number,to_number,status,metadata,last_event_at)
  VALUES
    (v_workspace_id,v_agent_id,v_contact_id,'retell',v_call_id,'inbound',
     v_from,v_to,'ringing',
     jsonb_build_object('retell_agent_id',v_retell_agent_id,'inbound_webhook_received',true),
     clock_timestamp())
  ON CONFLICT(provider,provider_call_id) WHERE provider_call_id IS NOT NULL
  DO UPDATE SET
    agent_id=excluded.agent_id,
    contact_id=coalesce(excluded.contact_id,voice_calls.contact_id),
    from_number=excluded.from_number,
    to_number=excluded.to_number,
    status=CASE WHEN voice_calls.status IN ('completed','failed','no_answer','transferred')
                THEN voice_calls.status ELSE 'ringing' END,
    metadata=voice_calls.metadata || excluded.metadata,
    last_event_at=clock_timestamp();

  RETURN jsonb_build_object('call_inbound',jsonb_build_object(
    'override_agent_id',v_retell_agent_id,
    'dynamic_variables',jsonb_build_object(
      'customer_name',coalesce(nullif(v_contact_name,''),'there'),
      'customer_phone',v_from,
      'business_name',v_workspace_name
    ),
    'metadata',jsonb_build_object(
      'aiw_workspace_id',v_workspace_id::text,
      'aiw_agent_id',v_agent_id::text,
      'aiw_call_id',v_call_id
    )
  ));
END;
$inbound$;

REVOKE ALL ON FUNCTION public.resolve_retell_inbound_call(jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.resolve_retell_inbound_call(jsonb) TO aiw_app;

COMMIT;
