-- Fence WhatsApp webhook retry workers with per-claim lease tokens.
-- A worker whose five-minute lease expired must not finish an event, even
-- when another worker has not reclaimed it yet.
BEGIN;

ALTER TABLE public.webhook_events
  ADD COLUMN IF NOT EXISTS processing_token uuid;

DROP FUNCTION IF EXISTS public.claim_whatsapp_webhook_events(integer,text);
DROP FUNCTION IF EXISTS public.finish_whatsapp_webhook_event(uuid,text,text);

CREATE FUNCTION public.claim_whatsapp_webhook_events(
  p_limit integer DEFAULT 10,
  p_external_event_id text DEFAULT NULL
) RETURNS TABLE(
  event_id uuid,
  external_event_id text,
  workspace_id uuid,
  owner_user_id uuid,
  payload jsonb,
  attempt_count integer,
  processing_token uuid
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path=pg_catalog,public
AS $$
BEGIN
  UPDATE public.webhook_events e
     SET status=CASE WHEN e.attempt_count>=5 THEN 'dead_letter' ELSE 'failed' END,
         processing_started_at=NULL,
         processing_token=NULL,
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
  ), claimed AS (
    UPDATE public.webhook_events e
       SET status='processing',
           attempt_count=e.attempt_count+1,
           processing_started_at=clock_timestamp(),
           processing_token=gen_random_uuid(),
           last_error=NULL
      FROM picked p
     WHERE e.id=p.id
    RETURNING e.*
  )
  SELECT c.id,c.external_event_id,c.workspace_id,w.owner_user_id,
         c.payload,c.attempt_count,c.processing_token
    FROM claimed c
    JOIN public.workspaces w ON w.id=c.workspace_id;
END;
$$;

CREATE FUNCTION public.finish_whatsapp_webhook_event(
  p_event_id uuid,
  p_processing_token uuid,
  p_outcome text,
  p_error text DEFAULT NULL
) RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path=pg_catalog,public
AS $$
DECLARE updated_id uuid;
BEGIN
  IF p_outcome NOT IN ('processed','ignored','failed') OR p_processing_token IS NULL THEN
    RETURN false;
  END IF;

  UPDATE public.webhook_events e
     SET status=CASE
           WHEN p_outcome='failed' AND e.attempt_count>=5 THEN 'dead_letter'
           ELSE p_outcome
         END,
         processed_at=CASE WHEN p_outcome IN ('processed','ignored') THEN clock_timestamp() ELSE NULL END,
         processing_started_at=NULL,
         processing_token=NULL,
         last_error=CASE WHEN p_outcome='failed' THEN left(coalesce(p_error,'Inbound processing failed'),500) ELSE NULL END,
         next_attempt_at=CASE
           WHEN p_outcome='failed' AND e.attempt_count<5
             THEN clock_timestamp()+make_interval(mins => least(30,power(2,e.attempt_count)::int))
           ELSE e.next_attempt_at
         END
   WHERE e.id=p_event_id
     AND e.provider='whatsapp'
     AND e.status='processing'
     AND e.processing_token=p_processing_token
     AND e.processing_started_at > clock_timestamp()-interval '5 minutes'
  RETURNING e.id INTO updated_id;

  RETURN updated_id IS NOT NULL;
END;
$$;

REVOKE ALL ON FUNCTION public.claim_whatsapp_webhook_events(integer,text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.finish_whatsapp_webhook_event(uuid,uuid,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.claim_whatsapp_webhook_events(integer,text) TO aiw_app;
GRANT EXECUTE ON FUNCTION public.finish_whatsapp_webhook_event(uuid,uuid,text,text) TO aiw_app;

COMMIT;
