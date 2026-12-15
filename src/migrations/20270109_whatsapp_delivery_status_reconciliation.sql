-- Reconcile provider delivery callbacks monotonically and by provider event time.
BEGIN;

CREATE OR REPLACE FUNCTION public.apply_whatsapp_delivery_status(
  p_external_message_id text,
  p_status text,
  p_errors jsonb,
  p_provider_timestamp bigint,
  p_callback_data text
) RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path=pg_catalog,public
AS $$
DECLARE
  v_workspace_id uuid;
  v_message_id uuid;
  v_current_status text;
  v_current_timestamp bigint;
  v_current_rank integer;
  v_incoming_rank integer;
BEGIN
  IF p_status NOT IN ('sent','delivered','read','failed')
     OR p_external_message_id IS NULL
     OR length(p_external_message_id)=0
     OR length(p_external_message_id)>256
     OR (p_provider_timestamp IS NOT NULL AND p_provider_timestamp < 0) THEN
    RETURN false;
  END IF;

  -- Resolve by either persisted message ID or the outbox's provider ID. The
  -- latter also supports recovery when a local message row was not yet updated.
  SELECT m.workspace_id,m.id,m.status,
         CASE
           WHEN coalesce(m.metadata->>'provider_status_timestamp','') ~ '^[0-9]+$'
           THEN (m.metadata->>'provider_status_timestamp')::bigint
           ELSE NULL
         END
    INTO v_workspace_id,v_message_id,v_current_status,v_current_timestamp
    FROM public.messages m
   WHERE m.direction='outbound'
     AND (
       m.external_message_id=p_external_message_id
       OR EXISTS (
         SELECT 1 FROM public.whatsapp_outbox o
          WHERE o.workspace_id=m.workspace_id AND o.message_id=m.id
            AND (
              o.provider_message_id=p_external_message_id
              OR (p_callback_data IS NOT NULL AND o.message_id::text=p_callback_data)
            )
       )
     )
   ORDER BY m.created_at DESC
   LIMIT 1
   FOR UPDATE;

  IF v_message_id IS NULL THEN
    RETURN false;
  END IF;

  v_current_status := coalesce(
    (SELECT metadata->>'delivery_state' FROM public.messages
      WHERE workspace_id=v_workspace_id AND id=v_message_id),
    v_current_status
  );
  v_current_rank := CASE v_current_status
    WHEN 'sent' THEN 1 WHEN 'failed' THEN 1 WHEN 'delivered' THEN 2 WHEN 'read' THEN 3 ELSE 0 END;
  v_incoming_rank := CASE p_status
    WHEN 'sent' THEN 1 WHEN 'delivered' THEN 2 WHEN 'read' THEN 3 ELSE 0 END;

  -- A callback with an older provider timestamp must never overwrite a newer one.
  IF p_provider_timestamp IS NOT NULL
     AND v_current_timestamp IS NOT NULL
     AND p_provider_timestamp < v_current_timestamp THEN
    RETURN true;
  END IF;

  -- Delivery is monotonic: sent cannot replace delivered/read; failed cannot
  -- replace any confirmed delivery. A later delivered/read callback may repair
  -- an earlier failed callback because it is stronger provider evidence.
  IF v_incoming_rank < v_current_rank
     OR (p_status='sent' AND v_current_status='failed')
     OR (p_status='failed' AND v_current_rank>=2) THEN
    RETURN true;
  END IF;

  UPDATE public.messages
     SET status=p_status,
         external_message_id=coalesce(external_message_id,p_external_message_id),
         metadata=metadata || jsonb_build_object(
           'delivery_state',p_status,
           'provider_status_at',CASE WHEN p_provider_timestamp IS NULL
             THEN clock_timestamp() ELSE to_timestamp(p_provider_timestamp) END,
           'provider_errors',coalesce(p_errors,'[]'::jsonb)
         ) || CASE WHEN p_provider_timestamp IS NULL THEN '{}'::jsonb
                   ELSE jsonb_build_object('provider_status_timestamp',p_provider_timestamp) END
   WHERE workspace_id=v_workspace_id AND id=v_message_id;

  UPDATE public.whatsapp_outbox
     SET status=CASE WHEN p_status='failed' THEN 'failed' ELSE 'sent' END,
         provider_message_id=p_external_message_id,
         processing_started_at=NULL,
         processing_token=NULL,
         last_error_code=CASE WHEN p_status='failed' THEN 'provider_delivery_failed' ELSE NULL END,
         updated_at=clock_timestamp()
   WHERE workspace_id=v_workspace_id AND message_id=v_message_id
     AND status IN ('processing','sent','unknown','failed');

  RETURN true;
END;
$$;

-- Preserve compatibility for callers that do not provide callback correlation data.
CREATE OR REPLACE FUNCTION public.apply_whatsapp_delivery_status(
  p_external_message_id text,p_status text,p_errors jsonb,p_provider_timestamp bigint
) RETURNS boolean
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,public
AS $$ SELECT public.apply_whatsapp_delivery_status(
  p_external_message_id,p_status,p_errors,p_provider_timestamp,NULL::text
); $$;

CREATE OR REPLACE FUNCTION public.apply_whatsapp_delivery_status(
  p_external_message_id text,p_status text,p_errors jsonb DEFAULT '[]'::jsonb
) RETURNS boolean
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,public
AS $$ SELECT public.apply_whatsapp_delivery_status(
  p_external_message_id,p_status,p_errors,NULL::bigint,NULL::text
); $$;

REVOKE ALL ON FUNCTION public.apply_whatsapp_delivery_status(text,text,jsonb,bigint,text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.apply_whatsapp_delivery_status(text,text,jsonb,bigint) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.apply_whatsapp_delivery_status(text,text,jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.apply_whatsapp_delivery_status(text,text,jsonb,bigint,text) TO aiw_app;
GRANT EXECUTE ON FUNCTION public.apply_whatsapp_delivery_status(text,text,jsonb,bigint) TO aiw_app;
GRANT EXECUTE ON FUNCTION public.apply_whatsapp_delivery_status(text,text,jsonb) TO aiw_app;

COMMIT;
