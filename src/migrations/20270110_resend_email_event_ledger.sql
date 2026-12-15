-- Idempotent Resend delivery-event ledger, scoped to outbound email messages.
BEGIN;

CREATE TABLE IF NOT EXISTS public.resend_email_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid REFERENCES public.workspaces(id) ON DELETE SET NULL,
  message_id uuid,
  provider_event_id text NOT NULL UNIQUE,
  provider_email_id text NOT NULL,
  event_type text NOT NULL CHECK (event_type IN (
    'email.sent','email.delivered','email.delivery_delayed','email.bounced',
    'email.complained','email.opened','email.clicked','email.failed','email.suppressed'
  )),
  occurred_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT resend_email_events_message_fk
    FOREIGN KEY(workspace_id,message_id)
    REFERENCES public.messages(workspace_id,id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_resend_email_events_message
  ON public.resend_email_events(workspace_id,message_id,occurred_at DESC)
  WHERE message_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_resend_email_events_provider_email
  ON public.resend_email_events(provider_email_id,occurred_at DESC);

ALTER TABLE public.resend_email_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.resend_email_events FROM PUBLIC,aiw_app;

CREATE OR REPLACE FUNCTION public.apply_resend_email_event(
  p_provider_event_id text,
  p_provider_email_id text,
  p_event_type text,
  p_occurred_at timestamptz DEFAULT NULL
) RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path=pg_catalog,public
AS $$
DECLARE
  v_workspace_id uuid;
  v_message_id uuid;
  v_inserted_id uuid;
  v_current_state text;
  v_current_rank integer;
  v_incoming_rank integer;
  v_event_time timestamptz := coalesce(p_occurred_at,clock_timestamp());
BEGIN
  IF p_provider_event_id IS NULL OR length(p_provider_event_id)=0 OR length(p_provider_event_id)>255
     OR p_provider_email_id IS NULL OR length(p_provider_email_id)=0 OR length(p_provider_email_id)>255
     OR p_event_type NOT IN (
       'email.sent','email.delivered','email.delivery_delayed','email.bounced',
       'email.complained','email.opened','email.clicked','email.failed','email.suppressed'
     ) THEN
    RETURN false;
  END IF;

  SELECT m.workspace_id,m.id
    INTO v_workspace_id,v_message_id
    FROM public.messages m
    JOIN public.conversations c
      ON c.workspace_id=m.workspace_id AND c.id=m.conversation_id
    JOIN public.channel_accounts ca
      ON ca.workspace_id=c.workspace_id AND ca.id=c.channel_account_id
   WHERE m.direction='outbound'
     AND m.external_message_id=p_provider_email_id
     AND ca.channel='email'
   ORDER BY m.created_at DESC
   LIMIT 1
   FOR UPDATE OF m;

  INSERT INTO public.resend_email_events(
    workspace_id,message_id,provider_event_id,provider_email_id,event_type,occurred_at
  ) VALUES (
    v_workspace_id,v_message_id,p_provider_event_id,p_provider_email_id,p_event_type,v_event_time
  )
  ON CONFLICT(provider_event_id) DO NOTHING
  RETURNING id INTO v_inserted_id;

  -- A repeated Svix event is acknowledged without applying it twice.
  IF v_inserted_id IS NULL THEN
    RETURN true;
  END IF;

  -- Delivered is stronger evidence than sent, delayed, bounced, failed or suppressed.
  -- Older events and weaker states remain in the ledger but cannot downgrade the message.
  IF v_message_id IS NOT NULL AND p_event_type IN (
    'email.sent','email.delivered','email.delivery_delayed','email.bounced',
    'email.failed','email.suppressed'
  ) THEN
    SELECT metadata->>'email_delivery_state'
      INTO v_current_state
      FROM public.messages
     WHERE workspace_id=v_workspace_id AND id=v_message_id;

    v_current_rank := CASE v_current_state
      WHEN 'email.sent' THEN 1
      WHEN 'email.delivery_delayed' THEN 1
      WHEN 'email.bounced' THEN 2
      WHEN 'email.failed' THEN 2
      WHEN 'email.suppressed' THEN 2
      WHEN 'email.delivered' THEN 3
      ELSE 0
    END;
    v_incoming_rank := CASE p_event_type
      WHEN 'email.sent' THEN 1
      WHEN 'email.delivery_delayed' THEN 1
      WHEN 'email.bounced' THEN 2
      WHEN 'email.failed' THEN 2
      WHEN 'email.suppressed' THEN 2
      WHEN 'email.delivered' THEN 3
      ELSE 0
    END;

    IF v_incoming_rank >= v_current_rank THEN
      UPDATE public.messages
         SET status=CASE p_event_type
           WHEN 'email.sent' THEN CASE WHEN status IN ('queued','sent') THEN 'sent' ELSE status END
           WHEN 'email.delivered' THEN 'delivered'
           WHEN 'email.bounced' THEN 'failed'
           WHEN 'email.failed' THEN 'failed'
           WHEN 'email.suppressed' THEN 'failed'
           ELSE status
         END,
         metadata=metadata || jsonb_build_object(
           'email_delivery_state',p_event_type,
           'email_delivery_event_at',v_event_time,
           'email_provider_email_id',p_provider_email_id
         )
       WHERE workspace_id=v_workspace_id AND id=v_message_id
         AND (
           coalesce(metadata->>'email_delivery_event_at','')=''
           OR (metadata->>'email_delivery_event_at')::timestamptz <= v_event_time
         );
    END IF;
  ELSIF v_message_id IS NOT NULL AND p_event_type='email.complained' THEN
    UPDATE public.messages
       SET metadata=metadata || jsonb_build_object(
         'email_complained',true,
         'email_complained_at',v_event_time
       )
     WHERE workspace_id=v_workspace_id AND id=v_message_id;
  END IF;

  RETURN true;
END;
$$;

REVOKE ALL ON FUNCTION public.apply_resend_email_event(text,text,text,timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.apply_resend_email_event(text,text,text,timestamptz) TO aiw_app;

COMMIT;
