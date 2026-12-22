-- Correlate Resend webhooks to durable messages even when the provider response was lost.
BEGIN;

CREATE OR REPLACE FUNCTION public.apply_resend_email_event(
  p_provider_event_id text,
  p_provider_email_id text,
  p_event_type text,
  p_occurred_at timestamptz,
  p_internal_message_id text
) RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path=pg_catalog,public
AS $$
DECLARE
  v_workspace_id uuid;
  v_message_id uuid;
  v_inserted_id uuid;
  v_existing_message_id uuid;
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
     )
     OR (p_internal_message_id IS NOT NULL AND p_internal_message_id !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$') THEN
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
     AND (
       m.external_message_id=p_provider_email_id
       OR (p_internal_message_id IS NOT NULL AND m.id=p_internal_message_id::uuid)
     )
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

  IF v_inserted_id IS NULL THEN
    SELECT message_id INTO v_existing_message_id
      FROM public.resend_email_events
     WHERE provider_event_id=p_provider_event_id
     FOR UPDATE;

    IF v_existing_message_id IS NOT NULL THEN
      RETURN true;
    END IF;

    -- The first delivery may have arrived before the local send response was saved.
    -- Attach the already-recorded event when the durable message/tag becomes resolvable.
    IF v_message_id IS NULL THEN
      RETURN false;
    END IF;

    UPDATE public.resend_email_events
       SET workspace_id=v_workspace_id,message_id=v_message_id
     WHERE provider_event_id=p_provider_event_id AND message_id IS NULL;
  ELSIF v_message_id IS NULL THEN
    -- Keep the event for correlation on Resend's retry, but ask the provider to retry.
    RETURN false;
  END IF;

  IF v_message_id IS NOT NULL THEN
    UPDATE public.messages
       SET external_message_id=coalesce(external_message_id,p_provider_email_id)
     WHERE workspace_id=v_workspace_id AND id=v_message_id;
  END IF;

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
         external_message_id=coalesce(external_message_id,p_provider_email_id),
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
  ELSIF v_message_id IS NOT NULL AND p_event_type IN ('email.complained','email.opened','email.clicked') THEN
    -- Complaint, open and click events prove the recipient server accepted the email.
    UPDATE public.messages
       SET status='delivered',
           metadata=metadata || jsonb_build_object(
             'email_delivery_state','email.delivered',
             'email_delivery_event_at',v_event_time
           ) || CASE WHEN p_event_type='email.complained'
                     THEN jsonb_build_object('email_complained',true,'email_complained_at',v_event_time)
                     WHEN p_event_type='email.opened'
                     THEN jsonb_build_object('email_opened_at',v_event_time)
                     ELSE jsonb_build_object('email_clicked_at',v_event_time) END
     WHERE workspace_id=v_workspace_id AND id=v_message_id
       AND (
         coalesce(metadata->>'email_delivery_event_at','')=''
         OR (metadata->>'email_delivery_event_at')::timestamptz <= v_event_time
       );
  END IF;

  UPDATE public.whatsapp_outbox o
     SET status=CASE WHEN m.status='failed' THEN 'failed' ELSE 'sent' END,
         provider_message_id=p_provider_email_id,
         processing_started_at=NULL,
         processing_token=NULL,
         last_error_code=CASE WHEN m.status='failed' THEN p_event_type ELSE NULL END,
         updated_at=clock_timestamp()
    FROM public.messages m
   WHERE o.workspace_id=v_workspace_id AND o.message_id=v_message_id
     AND m.workspace_id=o.workspace_id AND m.id=o.message_id
     AND o.status IN ('queued','processing','sent','unknown','failed');

  RETURN true;
END;
$$;

CREATE OR REPLACE FUNCTION public.apply_resend_email_event(
  p_provider_event_id text,
  p_provider_email_id text,
  p_event_type text,
  p_occurred_at timestamptz DEFAULT NULL
) RETURNS boolean
LANGUAGE sql
SECURITY DEFINER
SET search_path=pg_catalog,public
AS $$
  SELECT public.apply_resend_email_event(
    p_provider_event_id,p_provider_email_id,p_event_type,p_occurred_at,NULL::text
  );
$$;

REVOKE ALL ON FUNCTION public.apply_resend_email_event(text,text,text,timestamptz,text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.apply_resend_email_event(text,text,text,timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.apply_resend_email_event(text,text,text,timestamptz,text) TO aiw_app;
GRANT EXECUTE ON FUNCTION public.apply_resend_email_event(text,text,text,timestamptz) TO aiw_app;

COMMIT;
