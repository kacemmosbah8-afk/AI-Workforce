-- Durable WhatsApp outbound delivery queue.
-- All messages are committed before provider I/O. Ambiguous provider outcomes are never blindly retried.
BEGIN;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname='messages_workspace_id_id_key'
      AND conrelid='public.messages'::regclass
  ) THEN
    ALTER TABLE public.messages
      ADD CONSTRAINT messages_workspace_id_id_key UNIQUE(workspace_id,id);
  END IF;
END;
$$;

CREATE TABLE IF NOT EXISTS public.whatsapp_outbox (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  message_id uuid NOT NULL,
  status text NOT NULL DEFAULT 'queued'
    CHECK(status IN ('queued','processing','sent','failed','unknown','dead_letter','cancelled')),
  attempt_count integer NOT NULL DEFAULT 0 CHECK(attempt_count>=0),
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  processing_started_at timestamptz,
  provider_message_id text,
  last_error_code text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT whatsapp_outbox_workspace_message_key UNIQUE(workspace_id,message_id),
  CONSTRAINT whatsapp_outbox_message_fk
    FOREIGN KEY(workspace_id,message_id)
    REFERENCES public.messages(workspace_id,id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_whatsapp_outbox_due
  ON public.whatsapp_outbox(next_attempt_at,created_at)
  WHERE status='queued';
CREATE INDEX IF NOT EXISTS idx_whatsapp_outbox_workspace_status
  ON public.whatsapp_outbox(workspace_id,status,created_at DESC);

ALTER TABLE public.whatsapp_outbox ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.whatsapp_outbox FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS whatsapp_outbox_tenant_access ON public.whatsapp_outbox;
CREATE POLICY whatsapp_outbox_tenant_access ON public.whatsapp_outbox
  USING (
    workspace_id::text=current_setting('app.workspace_id',true)
    AND EXISTS(
      SELECT 1 FROM public.workspace_members m
      WHERE m.workspace_id=whatsapp_outbox.workspace_id
        AND m.user_id::text=current_setting('app.user_id',true)
        AND m.status='active'
    )
  )
  WITH CHECK (
    workspace_id::text=current_setting('app.workspace_id',true)
    AND EXISTS(
      SELECT 1 FROM public.workspace_members m
      WHERE m.workspace_id=whatsapp_outbox.workspace_id
        AND m.user_id::text=current_setting('app.user_id',true)
        AND m.status='active'
    )
  );

GRANT SELECT,INSERT,UPDATE ON public.whatsapp_outbox TO aiw_app;
REVOKE DELETE,TRUNCATE ON public.whatsapp_outbox FROM aiw_app;

CREATE OR REPLACE FUNCTION public.claim_whatsapp_outbox(
  p_limit integer DEFAULT 20,
  p_message_id uuid DEFAULT NULL
) RETURNS TABLE(
  outbox_id uuid,
  workspace_id uuid,
  owner_user_id uuid,
  conversation_id uuid,
  message_id uuid,
  message_content text,
  attempt_count integer
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path=pg_catalog,public
AS $$
BEGIN
  -- A worker lease that expired after an HTTP request is ambiguous. Never resend it automatically.
  -- An expired HTTP attempt is ambiguous: mark it unknown, stop the conversation and create a human-review handoff.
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
     AND c.status IN ('open','pending');

  INSERT INTO public.handoffs(workspace_id,conversation_id,reason,status)
  SELECT m.workspace_id,m.conversation_id,
         'WhatsApp delivery outcome is uncertain; verify provider status before replying','open'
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
     SET status='unknown',processing_started_at=NULL,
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
     SET status='cancelled',
         updated_at=clock_timestamp()
    FROM public.messages m
    JOIN public.conversations c
      ON c.workspace_id=m.workspace_id AND c.id=m.conversation_id
   WHERE m.workspace_id=o.workspace_id AND m.id=o.message_id
     AND o.status='queued'
     AND c.status IN ('handed_off','closed','archived');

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
       AND m.sender_type='agent'
       AND m.status='queued'
       AND c.status IN ('open','pending')
     ORDER BY o.created_at
     FOR UPDATE OF o SKIP LOCKED
     LIMIT greatest(1,least(coalesce(p_limit,20),100))
  )
  UPDATE public.whatsapp_outbox o
     SET status='processing',
         attempt_count=o.attempt_count+1,
         processing_started_at=clock_timestamp(),
         updated_at=clock_timestamp()
    FROM picked p,
         public.messages m,
         public.conversations c,
         public.workspaces w
   WHERE o.id=p.id
     AND m.workspace_id=o.workspace_id AND m.id=o.message_id
     AND c.workspace_id=m.workspace_id AND c.id=m.conversation_id
     AND w.id=o.workspace_id
  RETURNING o.id,o.workspace_id,w.owner_user_id,c.id,m.id,m.content,o.attempt_count;
END;
$$;

REVOKE ALL ON FUNCTION public.claim_whatsapp_outbox(integer,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.claim_whatsapp_outbox(integer,uuid) TO aiw_app;


CREATE OR REPLACE FUNCTION public.apply_whatsapp_delivery_status(
  p_external_message_id text,
  p_status text,
  p_errors jsonb DEFAULT '[]'::jsonb
) RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path=pg_catalog,public
AS $$
DECLARE
  v_workspace_id uuid;
  v_message_id uuid;
BEGIN
  IF p_status NOT IN ('sent','delivered','read','failed')
     OR p_external_message_id IS NULL OR length(p_external_message_id)>256 THEN
    RETURN false;
  END IF;

  SELECT m.workspace_id,m.id
    INTO v_workspace_id,v_message_id
    FROM public.messages m
   WHERE m.external_message_id=p_external_message_id
     AND m.direction='outbound'
   ORDER BY m.created_at DESC
   LIMIT 1
   FOR UPDATE;

  IF v_message_id IS NULL THEN RETURN false; END IF;

  UPDATE public.messages
     SET status=p_status,
         metadata=metadata || jsonb_build_object(
           'provider_status_at',clock_timestamp(),
           'provider_errors',coalesce(p_errors,'[]'::jsonb)
         )
   WHERE workspace_id=v_workspace_id AND id=v_message_id;

  UPDATE public.whatsapp_outbox
     SET status=CASE WHEN p_status='failed' THEN 'failed' ELSE 'sent' END,
         provider_message_id=p_external_message_id,
         processing_started_at=NULL,
         last_error_code=CASE WHEN p_status='failed' THEN 'provider_delivery_failed' ELSE NULL END,
         updated_at=clock_timestamp()
   WHERE workspace_id=v_workspace_id AND message_id=v_message_id
     AND status IN ('processing','sent','unknown','failed');

  RETURN true;
END;
$$;

REVOKE ALL ON FUNCTION public.apply_whatsapp_delivery_status(text,text,jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.apply_whatsapp_delivery_status(text,text,jsonb) TO aiw_app;

COMMIT;
