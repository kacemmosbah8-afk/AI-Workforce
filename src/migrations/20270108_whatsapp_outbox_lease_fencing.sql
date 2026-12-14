-- Fence every outbound delivery attempt so a stale worker cannot commit after lease expiry or reclaim.
BEGIN;

ALTER TABLE public.whatsapp_outbox
  ADD COLUMN IF NOT EXISTS processing_token uuid;

DROP FUNCTION IF EXISTS public.claim_whatsapp_outbox(integer,uuid);

CREATE FUNCTION public.claim_whatsapp_outbox(
  p_limit integer DEFAULT 20,
  p_message_id uuid DEFAULT NULL
) RETURNS TABLE(
  outbox_id uuid,
  workspace_id uuid,
  owner_user_id uuid,
  conversation_id uuid,
  message_id uuid,
  message_content text,
  attempt_count integer,
  processing_token uuid
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path=pg_catalog,public
AS $$
BEGIN
  -- An expired provider request has an uncertain outcome: never resend it automatically.
  UPDATE public.messages m
     SET status='failed',
         metadata=metadata || jsonb_build_object('delivery_state','unknown','delivery_error_code','delivery_lease_expired')
    FROM public.whatsapp_outbox o
   WHERE o.workspace_id=m.workspace_id AND o.message_id=m.id
     AND o.status='processing'
     AND o.processing_started_at < clock_timestamp()-interval '5 minutes'
     AND m.status='queued';

  UPDATE public.conversations c
     SET status='handed_off',updated_at=clock_timestamp()
    FROM public.messages m
    JOIN public.whatsapp_outbox o ON o.workspace_id=m.workspace_id AND o.message_id=m.id
   WHERE c.workspace_id=m.workspace_id AND c.id=m.conversation_id
     AND o.status='processing'
     AND o.processing_started_at < clock_timestamp()-interval '5 minutes'
     AND (c.status IN ('open','pending') OR (m.sender_type='human' AND c.status='handed_off'));

  INSERT INTO public.handoffs(workspace_id,conversation_id,reason,status)
  SELECT m.workspace_id,m.conversation_id,
         'Channel delivery outcome is uncertain; verify provider status before replying','open'
    FROM public.messages m
    JOIN public.whatsapp_outbox o ON o.workspace_id=m.workspace_id AND o.message_id=m.id
   WHERE o.status='processing'
     AND o.processing_started_at < clock_timestamp()-interval '5 minutes'
     AND NOT EXISTS (
       SELECT 1 FROM public.handoffs h
        WHERE h.workspace_id=m.workspace_id AND h.conversation_id=m.conversation_id
          AND h.status IN ('open','accepted')
     );

  UPDATE public.whatsapp_outbox o
     SET status='unknown',processing_started_at=NULL,processing_token=NULL,
         last_error_code='delivery_lease_expired',updated_at=clock_timestamp()
    FROM public.messages m
   WHERE m.workspace_id=o.workspace_id AND m.id=o.message_id
     AND o.status='processing'
     AND o.processing_started_at < clock_timestamp()-interval '5 minutes';

  UPDATE public.whatsapp_outbox o
     SET status='dead_letter',
         last_error_code='retry_limit_reached',
         updated_at=clock_timestamp()
   WHERE o.status='queued' AND o.attempt_count>=5;

  UPDATE public.whatsapp_outbox o
     SET status='cancelled',processing_token=NULL,
         updated_at=clock_timestamp()
    FROM public.messages m
    JOIN public.conversations c
      ON c.workspace_id=m.workspace_id AND c.id=m.conversation_id
   WHERE m.workspace_id=o.workspace_id AND m.id=o.message_id
     AND o.status='queued'
     AND (c.status IN ('closed','archived') OR (c.status='handed_off' AND m.sender_type='agent'));

  RETURN QUERY
  WITH picked AS (
    SELECT o.id
      FROM public.whatsapp_outbox o
      JOIN public.messages m
        ON m.workspace_id=o.workspace_id AND m.id=o.message_id
      JOIN public.conversations c
        ON c.workspace_id=m.workspace_id AND c.id=m.conversation_id
     WHERE o.status='queued'
       AND o.next_attempt_at<=clock_timestamp()
       AND o.attempt_count<5
       AND (p_message_id IS NULL OR o.message_id=p_message_id)
       AND m.direction='outbound'
       AND m.sender_type IN ('agent','human')
       AND m.status='queued'
       AND (c.status IN ('open','pending') OR (m.sender_type='human' AND c.status='handed_off'))
     ORDER BY o.created_at
     FOR UPDATE OF o SKIP LOCKED
     LIMIT greatest(1,least(coalesce(p_limit,20),100))
  )
  UPDATE public.whatsapp_outbox o
     SET status='processing',
         attempt_count=o.attempt_count+1,
         processing_started_at=clock_timestamp(),
         processing_token=gen_random_uuid(),
         updated_at=clock_timestamp()
    FROM picked p,
         public.messages m,
         public.conversations c,
         public.workspaces w
   WHERE o.id=p.id
     AND m.workspace_id=o.workspace_id AND m.id=o.message_id
     AND c.workspace_id=m.workspace_id AND c.id=m.conversation_id
     AND w.id=o.workspace_id
  RETURNING o.id,o.workspace_id,w.owner_user_id,c.id,m.id,m.content,o.attempt_count,o.processing_token;
END;
$$;

REVOKE ALL ON FUNCTION public.claim_whatsapp_outbox(integer,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.claim_whatsapp_outbox(integer,uuid) TO aiw_app;

COMMIT;
