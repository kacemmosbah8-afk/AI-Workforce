-- Server-owned retry and reconciliation functions for WhatsApp webhook events.
BEGIN;

CREATE OR REPLACE FUNCTION public.claim_whatsapp_webhook_events(
  p_limit integer DEFAULT 10,
  p_external_event_id text DEFAULT NULL
) RETURNS TABLE(
  event_id uuid,
  external_event_id text,
  workspace_id uuid,
  owner_user_id uuid,
  payload jsonb,
  attempt_count integer
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path=pg_catalog,public
AS $$
BEGIN
  -- Recover abandoned processing leases with backoff; never leave them stuck forever.
  UPDATE public.webhook_events e
     SET status=CASE WHEN e.attempt_count>=5 THEN 'dead_letter' ELSE 'failed' END,
         processing_started_at=NULL,
         last_error='Processing lease expired',
         next_attempt_at=clock_timestamp()+make_interval(mins => least(30,power(2,e.attempt_count)::int))
   WHERE e.provider='whatsapp'
     AND e.status='processing'
     AND e.processing_started_at < clock_timestamp()-interval '5 minutes';

  RETURN QUERY
  WITH picked AS (
    SELECT e.id
      FROM public.webhook_events e
     WHERE e.provider='whatsapp'
       AND e.event_type='message'
       AND e.workspace_id IS NOT NULL
       AND e.status IN ('received','failed')
       AND e.attempt_count<5
       AND e.next_attempt_at<=clock_timestamp()
       AND (p_external_event_id IS NULL OR e.external_event_id=p_external_event_id)
     ORDER BY e.received_at
     FOR UPDATE SKIP LOCKED
     LIMIT greatest(1,least(coalesce(p_limit,10),50))
  )
  UPDATE public.webhook_events e
     SET status='processing',
         attempt_count=e.attempt_count+1,
         processing_started_at=clock_timestamp(),
         last_error=NULL
    FROM picked p,public.workspaces w
   WHERE e.id=p.id AND w.id=e.workspace_id
  RETURNING e.id,e.external_event_id,e.workspace_id,w.owner_user_id,e.payload,e.attempt_count;
END;
$$;

CREATE OR REPLACE FUNCTION public.finish_whatsapp_webhook_event(
  p_event_id uuid,
  p_outcome text,
  p_error text DEFAULT NULL
) RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path=pg_catalog,public
AS $$
DECLARE updated_id uuid;
BEGIN
  IF p_outcome NOT IN ('processed','ignored','failed') THEN RETURN false; END IF;

  UPDATE public.webhook_events e
     SET status=CASE
           WHEN p_outcome='failed' AND e.attempt_count>=5 THEN 'dead_letter'
           ELSE p_outcome
         END,
         processed_at=CASE WHEN p_outcome IN ('processed','ignored') THEN clock_timestamp() ELSE NULL END,
         processing_started_at=NULL,
         last_error=CASE WHEN p_outcome='failed' THEN left(coalesce(p_error,'Inbound processing failed'),500) ELSE NULL END,
         next_attempt_at=CASE
           WHEN p_outcome='failed' AND e.attempt_count<5
             THEN clock_timestamp()+make_interval(mins => least(30,power(2,e.attempt_count)::int))
           ELSE e.next_attempt_at
         END
   WHERE e.id=p_event_id AND e.provider='whatsapp' AND e.status='processing'
  RETURNING e.id INTO updated_id;

  RETURN updated_id IS NOT NULL;
END;
$$;

CREATE OR REPLACE FUNCTION public.apply_whatsapp_account_status(
  p_waba_id text,
  p_status text,
  p_event text,
  p_reason text DEFAULT NULL
) RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path=pg_catalog,public
AS $$
DECLARE changed_accounts integer:=0;
BEGIN
  IF p_waba_id IS NULL OR length(p_waba_id)>128
     OR p_status NOT IN ('connected','disconnected','error')
     OR p_event NOT IN ('ACCOUNT_DELETED','PARTNER_REMOVED','PARTNER_APP_UNINSTALLED','ACCOUNT_OFFBOARDED',
                        'ACCOUNT_RESTRICTION','ACCOUNT_VIOLATION','DISABLED_UPDATE','ACCOUNT_RECONNECTED') THEN
    RETURN 0;
  END IF;

  UPDATE public.channel_accounts
     SET status=p_status,
         credential_metadata=credential_metadata || jsonb_build_object(
           'last_account_event',p_event,
           'last_account_event_at',clock_timestamp(),
           'last_account_event_reason',left(p_reason,200)
         ),
         updated_at=clock_timestamp()
   WHERE channel='whatsapp' AND credential_metadata->>'waba_id'=p_waba_id;
  GET DIAGNOSTICS changed_accounts=ROW_COUNT;

  UPDATE public.integrations
     SET status=p_status,
         config=config || jsonb_build_object('last_account_event',p_event,'last_account_event_at',clock_timestamp()),
         updated_at=clock_timestamp()
   WHERE provider='whatsapp' AND config->>'waba_id'=p_waba_id;

  RETURN changed_accounts;
END;
$$;

REVOKE ALL ON FUNCTION public.claim_whatsapp_webhook_events(integer,text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.finish_whatsapp_webhook_event(uuid,text,text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.apply_whatsapp_account_status(text,text,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.claim_whatsapp_webhook_events(integer,text) TO aiw_app;
GRANT EXECUTE ON FUNCTION public.finish_whatsapp_webhook_event(uuid,text,text) TO aiw_app;
GRANT EXECUTE ON FUNCTION public.apply_whatsapp_account_status(text,text,text,text) TO aiw_app;

COMMIT;
