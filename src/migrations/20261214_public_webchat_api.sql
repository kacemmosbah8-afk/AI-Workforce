-- Public hosted Live Chat endpoints. Public access is mediated exclusively by narrow SECURITY DEFINER functions.
BEGIN;

CREATE TABLE IF NOT EXISTS public.webchat_rate_limits (
  key_hash text NOT NULL CHECK (length(key_hash)=64),
  window_started_at timestamptz NOT NULL,
  hit_count integer NOT NULL CHECK (hit_count >= 0),
  PRIMARY KEY(key_hash,window_started_at)
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_messages_workspace_id_id
  ON public.messages(workspace_id,id);

CREATE INDEX IF NOT EXISTS idx_webchat_rate_limits_window
  ON public.webchat_rate_limits(window_started_at);

CREATE TABLE IF NOT EXISTS public.webchat_message_receipts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL,
  session_id uuid NOT NULL,
  client_message_id text NOT NULL CHECK (length(client_message_id) BETWEEN 8 AND 100),
  message_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT webchat_receipt_session_fk
    FOREIGN KEY(workspace_id,session_id)
    REFERENCES public.webchat_sessions(workspace_id,id) ON DELETE CASCADE,
  CONSTRAINT webchat_receipt_message_fk
    FOREIGN KEY(workspace_id,message_id)
    REFERENCES public.messages(workspace_id,id) ON DELETE CASCADE,
  CONSTRAINT webchat_receipt_idempotency UNIQUE(session_id,client_message_id)
);

CREATE INDEX IF NOT EXISTS idx_webchat_receipts_created
  ON public.webchat_message_receipts(created_at);

ALTER TABLE public.webchat_rate_limits ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.webchat_rate_limits FORCE ROW LEVEL SECURITY;
ALTER TABLE public.webchat_message_receipts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.webchat_message_receipts FORCE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION public.consume_webchat_rate_limit(p_key_hash text,p_limit integer)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path=pg_catalog,public
AS $fn$
DECLARE current_hits integer;
BEGIN
  IF p_key_hash IS NULL OR length(p_key_hash)<>64 OR p_limit<1 THEN RETURN false; END IF;
  IF mod(abs(hashtext(p_key_hash)::bigint),100)=0 THEN
    DELETE FROM public.webchat_rate_limits
     WHERE window_started_at<clock_timestamp()-interval '2 days';
  END IF;
  INSERT INTO public.webchat_rate_limits(key_hash,window_started_at,hit_count)
  VALUES(p_key_hash,date_trunc('minute',clock_timestamp()),1)
  ON CONFLICT(key_hash,window_started_at) DO UPDATE
    SET hit_count=public.webchat_rate_limits.hit_count+1
  RETURNING hit_count INTO current_hits;
  RETURN current_hits<=p_limit;
END;
$fn$;

CREATE OR REPLACE FUNCTION public.get_public_webchat_config(p_public_key_hash text,p_origin text)
RETURNS TABLE(display_name text,welcome_message text,accent_color text,launcher_position text,locale text)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path=pg_catalog,public
AS $fn$
  SELECT c.display_name,c.welcome_message,c.accent_color,c.launcher_position,c.locale
    FROM public.webchat_configs c
   WHERE c.public_key_hash=p_public_key_hash
     AND c.is_enabled=true
     AND p_origin=ANY(c.allowed_origins)
     AND EXISTS (
       SELECT 1 FROM public.agents a
        WHERE a.workspace_id=c.workspace_id AND a.id=c.agent_id
          AND a.status='active' AND a.deleted_at IS NULL
     )
   LIMIT 1
$fn$;

CREATE OR REPLACE FUNCTION public.create_public_webchat_session(
  p_public_key_hash text,p_origin text,p_ip_hash text,p_visitor_token_hash text
)
RETURNS TABLE(workspace_id uuid,config_id uuid,agent_id uuid,conversation_id uuid,contact_id uuid,display_name text,welcome_message text,accent_color text,locale text)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path=pg_catalog,public
AS $fn$
DECLARE
  cfg public.webchat_configs%ROWTYPE;
  visitor_contact uuid;
  visitor_conversation uuid;
  existing public.webchat_sessions%ROWTYPE;
BEGIN
  IF p_visitor_token_hash IS NULL OR length(p_visitor_token_hash)<>64
     OR p_visitor_token_hash !~ '^[0-9a-f]{64}$' THEN RETURN; END IF;

  SELECT * INTO cfg FROM public.webchat_configs c
   WHERE c.public_key_hash=p_public_key_hash AND c.is_enabled=true
     AND p_origin=ANY(c.allowed_origins)
   LIMIT 1;
  IF NOT FOUND THEN RETURN; END IF;
  IF NOT public.consume_webchat_rate_limit(p_ip_hash,30) THEN
    RAISE EXCEPTION 'rate_limited' USING ERRCODE='P0001';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.agents a WHERE a.workspace_id=cfg.workspace_id AND a.id=cfg.agent_id AND a.status='active' AND a.deleted_at IS NULL) THEN RETURN; END IF;

  -- Serialize session creation for a visitor token to prevent duplicate contacts,
  -- conversations, or unique-token races under concurrent browser requests.
  PERFORM pg_advisory_xact_lock(hashtext(p_visitor_token_hash));

  SELECT * INTO existing FROM public.webchat_sessions s
   WHERE s.visitor_token_hash=p_visitor_token_hash
   LIMIT 1;
  IF FOUND THEN
    IF existing.workspace_id<>cfg.workspace_id OR existing.config_id<>cfg.id
       OR existing.status IN ('closed','blocked') THEN RETURN; END IF;
    UPDATE public.webchat_sessions SET status='active',last_seen_at=now(),expires_at=now()+interval '7 days'
     WHERE workspace_id=cfg.workspace_id AND id=existing.id;
    RETURN QUERY SELECT cfg.workspace_id,cfg.id,cfg.agent_id,existing.conversation_id,existing.contact_id,
      cfg.display_name,cfg.welcome_message,cfg.accent_color,cfg.locale;
    RETURN;
  END IF;

  INSERT INTO public.contacts(workspace_id,channel,external_contact_id,name,metadata)
  VALUES(cfg.workspace_id,'webchat','visitor:'||left(p_visitor_token_hash,40),'Website visitor',
    jsonb_build_object('source','hosted_live_chat'))
  ON CONFLICT DO NOTHING;

  SELECT c.id INTO visitor_contact
    FROM public.contacts c
   WHERE c.workspace_id=cfg.workspace_id
     AND c.channel='webchat'
     AND c.external_contact_id='visitor:'||left(p_visitor_token_hash,40)
   LIMIT 1;
  IF visitor_contact IS NULL THEN RETURN; END IF;

  SELECT co.id INTO visitor_conversation
    FROM public.conversations co
   WHERE co.workspace_id=cfg.workspace_id AND co.contact_id=visitor_contact
     AND co.channel_account_id=cfg.channel_account_id AND co.agent_id=cfg.agent_id
     AND co.status IN ('open','pending')
   ORDER BY co.created_at DESC LIMIT 1;
  IF visitor_conversation IS NULL THEN
    INSERT INTO public.conversations(workspace_id,agent_id,contact_id,channel_account_id,status,metadata)
    VALUES(cfg.workspace_id,cfg.agent_id,visitor_contact,cfg.channel_account_id,'open',
      jsonb_build_object('source','hosted_live_chat'))
    RETURNING id INTO visitor_conversation;
  END IF;

  INSERT INTO public.webchat_sessions(workspace_id,config_id,conversation_id,contact_id,
    visitor_token_hash,origin,status,expires_at)
  VALUES(cfg.workspace_id,cfg.id,visitor_conversation,visitor_contact,p_visitor_token_hash,p_origin,'active',now()+interval '7 days');

  RETURN QUERY SELECT cfg.workspace_id,cfg.id,cfg.agent_id,visitor_conversation,visitor_contact,
    cfg.display_name,cfg.welcome_message,cfg.accent_color,cfg.locale;
END;
$fn$;

CREATE OR REPLACE FUNCTION public.append_public_webchat_message(
  p_visitor_token_hash text,p_origin text,p_ip_hash text,p_content text,p_client_message_id text
)
RETURNS TABLE(workspace_id uuid,agent_id uuid,conversation_id uuid,contact_id uuid,message_id uuid,should_respond boolean,actor_user_id uuid)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path=pg_catalog,public
AS $fn$
DECLARE
  s public.webchat_sessions%ROWTYPE;
  cfg public.webchat_configs%ROWTYPE;
  prior uuid;
  new_message uuid;
  conversation_status text;
BEGIN
  SELECT * INTO s FROM public.webchat_sessions
   WHERE visitor_token_hash=p_visitor_token_hash AND status='active' AND expires_at>now()
   LIMIT 1;
  IF NOT FOUND THEN RETURN; END IF;
  SELECT * INTO cfg FROM public.webchat_configs c
   WHERE c.id=s.config_id AND c.workspace_id=s.workspace_id AND c.is_enabled=true
     AND p_origin=s.origin AND p_origin=ANY(c.allowed_origins)
     AND EXISTS (SELECT 1 FROM public.agents a WHERE a.workspace_id=s.workspace_id AND a.id=c.agent_id AND a.status='active' AND a.deleted_at IS NULL)
   LIMIT 1;
  IF NOT FOUND THEN RETURN; END IF;
  IF p_content IS NULL OR length(p_content)<1 OR length(p_content)>4000 OR p_client_message_id IS NULL
     OR length(p_client_message_id)<8 OR length(p_client_message_id)>100 THEN RETURN; END IF;
  IF NOT public.consume_webchat_rate_limit(p_ip_hash,20) THEN
    RAISE EXCEPTION 'rate_limited' USING ERRCODE='P0001';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext(s.id::text),hashtext(p_client_message_id));
  SELECT message_id INTO prior FROM public.webchat_message_receipts
   WHERE session_id=s.id AND client_message_id=p_client_message_id;
  IF prior IS NOT NULL THEN
    RETURN QUERY SELECT s.workspace_id,cfg.agent_id,s.conversation_id,s.contact_id,prior,false,
      (SELECT wm.user_id FROM public.workspace_members wm WHERE wm.workspace_id=s.workspace_id AND wm.role='owner' AND wm.status='active' ORDER BY wm.created_at NULLS LAST LIMIT 1);
    RETURN;
  END IF;

  UPDATE public.webchat_sessions SET message_count=message_count+1,last_seen_at=now(),
    expires_at=now()+interval '7 days'
   WHERE id=s.id AND message_count<10000;
  IF NOT FOUND THEN RETURN; END IF;

  INSERT INTO public.messages(workspace_id,conversation_id,direction,sender_type,content,status,metadata)
  VALUES(s.workspace_id,s.conversation_id,'inbound','contact',p_content,'received',
    jsonb_build_object('channel','webchat','client_message_id',p_client_message_id))
  RETURNING id INTO new_message;
  INSERT INTO public.webchat_message_receipts(workspace_id,session_id,client_message_id,message_id)
  VALUES(s.workspace_id,s.id,p_client_message_id,new_message);
  UPDATE public.conversations SET last_message_at=now(),updated_at=now()
   WHERE workspace_id=s.workspace_id AND id=s.conversation_id;
  SELECT status INTO conversation_status FROM public.conversations
   WHERE workspace_id=s.workspace_id AND id=s.conversation_id;
  RETURN QUERY SELECT s.workspace_id,cfg.agent_id,s.conversation_id,s.contact_id,new_message,
    (conversation_status='open'),
    (SELECT wm.user_id FROM public.workspace_members wm WHERE wm.workspace_id=s.workspace_id AND wm.role='owner' AND wm.status='active' ORDER BY wm.created_at NULLS LAST LIMIT 1);
END;
$fn$;

CREATE OR REPLACE FUNCTION public.read_public_webchat_messages(
  p_visitor_token_hash text,p_origin text,p_after timestamptz,p_limit integer DEFAULT 50
)
RETURNS TABLE(id uuid,direction text,sender_type text,content text,status text,created_at timestamptz,client_message_id text)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path=pg_catalog,public
AS $fn$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.webchat_sessions s
      JOIN public.webchat_configs c ON c.workspace_id=s.workspace_id AND c.id=s.config_id
     WHERE s.visitor_token_hash=p_visitor_token_hash AND s.status='active'
       AND s.expires_at>now() AND c.is_enabled=true
       AND s.origin=p_origin AND p_origin=ANY(c.allowed_origins)
  ) THEN RETURN; END IF;
  IF NOT public.consume_webchat_rate_limit(p_visitor_token_hash,60) THEN
    RAISE EXCEPTION 'rate_limited' USING ERRCODE='P0001';
  END IF;
  RETURN QUERY
  SELECT m.id,m.direction,m.sender_type,m.content,m.status,m.created_at,m.metadata->>'client_message_id'
    FROM public.webchat_sessions s
    JOIN public.webchat_configs c ON c.workspace_id=s.workspace_id AND c.id=s.config_id
    JOIN public.messages m ON m.workspace_id=s.workspace_id AND m.conversation_id=s.conversation_id
   WHERE s.visitor_token_hash=p_visitor_token_hash AND s.status='active'
     AND s.expires_at>now() AND c.is_enabled=true
     AND s.origin=p_origin AND p_origin=ANY(c.allowed_origins)
     AND m.direction IN ('inbound','outbound','system')
     AND (p_after IS NULL OR m.created_at>p_after)
   ORDER BY m.created_at,m.id
   LIMIT greatest(1,least(coalesce(p_limit,50),100));
END;
$fn$;

CREATE OR REPLACE FUNCTION public.get_public_webchat_status(
  p_visitor_token_hash text,p_origin text
)
RETURNS TABLE(conversation_status text,handoff_active boolean)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path=pg_catalog,public
AS $fn$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.webchat_sessions s
      JOIN public.webchat_configs c ON c.workspace_id=s.workspace_id AND c.id=s.config_id
     WHERE s.visitor_token_hash=p_visitor_token_hash AND s.status='active'
       AND s.expires_at>now() AND c.is_enabled=true
       AND s.origin=p_origin AND p_origin=ANY(c.allowed_origins)
  ) THEN RETURN; END IF;
  IF NOT public.consume_webchat_rate_limit(p_visitor_token_hash,60) THEN
    RAISE EXCEPTION 'rate_limited' USING ERRCODE='P0001';
  END IF;
  RETURN QUERY
  SELECT co.status,(co.status='handed_off')
    FROM public.webchat_sessions s
    JOIN public.webchat_configs c ON c.workspace_id=s.workspace_id AND c.id=s.config_id
    JOIN public.conversations co ON co.workspace_id=s.workspace_id AND co.id=s.conversation_id
   WHERE s.visitor_token_hash=p_visitor_token_hash AND s.status='active'
     AND s.expires_at>now() AND c.is_enabled=true
     AND s.origin=p_origin AND p_origin=ANY(c.allowed_origins)
   LIMIT 1;
END;
$fn$;

REVOKE ALL ON FUNCTION public.consume_webchat_rate_limit(text,integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.get_public_webchat_config(text,text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.create_public_webchat_session(text,text,text,text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.append_public_webchat_message(text,text,text,text,text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.read_public_webchat_messages(text,text,timestamptz,integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.get_public_webchat_status(text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_public_webchat_config(text,text) TO aiw_app;
GRANT EXECUTE ON FUNCTION public.create_public_webchat_session(text,text,text,text) TO aiw_app;
GRANT EXECUTE ON FUNCTION public.append_public_webchat_message(text,text,text,text,text) TO aiw_app;
GRANT EXECUTE ON FUNCTION public.read_public_webchat_messages(text,text,timestamptz,integer) TO aiw_app;
GRANT EXECUTE ON FUNCTION public.get_public_webchat_status(text,text) TO aiw_app;

COMMIT;
 THEN RETURN; END IF;

  SELECT * INTO cfg FROM public.webchat_configs c
   WHERE c.public_key_hash=p_public_key_hash AND c.is_enabled=true
     AND p_origin=ANY(c.allowed_origins)
   LIMIT 1;
  IF NOT FOUND THEN RETURN; END IF;
  IF NOT public.consume_webchat_rate_limit(p_ip_hash,30) THEN
    RAISE EXCEPTION 'rate_limited' USING ERRCODE='P0001';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.agents a WHERE a.workspace_id=cfg.workspace_id AND a.id=cfg.agent_id AND a.status='active' AND a.deleted_at IS NULL) THEN RETURN; END IF;

  SELECT * INTO existing FROM public.webchat_sessions s
   WHERE s.visitor_token_hash=p_visitor_token_hash AND s.workspace_id=cfg.workspace_id
     AND s.config_id=cfg.id AND s.status IN ('active','expired')
   LIMIT 1;
  IF FOUND THEN
    UPDATE public.webchat_sessions SET status='active',last_seen_at=now(),expires_at=now()+interval '7 days'
     WHERE id=existing.id;
    RETURN QUERY SELECT cfg.workspace_id,cfg.id,cfg.agent_id,existing.conversation_id,existing.contact_id,
      cfg.display_name,cfg.welcome_message,cfg.accent_color,cfg.locale;
    RETURN;
  END IF;

  INSERT INTO public.contacts(workspace_id,channel,external_contact_id,name,metadata)
  VALUES(cfg.workspace_id,'webchat','visitor:'||left(p_visitor_token_hash,40),'Website visitor',
    jsonb_build_object('source','hosted_live_chat'))
  ON CONFLICT DO NOTHING;

  SELECT c.id INTO visitor_contact
    FROM public.contacts c
   WHERE c.workspace_id=cfg.workspace_id
     AND c.channel='webchat'
     AND c.external_contact_id='visitor:'||left(p_visitor_token_hash,40)
   LIMIT 1;
  IF visitor_contact IS NULL THEN RETURN; END IF;

  SELECT co.id INTO visitor_conversation
    FROM public.conversations co
   WHERE co.workspace_id=cfg.workspace_id AND co.contact_id=visitor_contact
     AND co.channel_account_id=cfg.channel_account_id AND co.agent_id=cfg.agent_id
     AND co.status IN ('open','pending')
   ORDER BY co.created_at DESC LIMIT 1;
  IF visitor_conversation IS NULL THEN
    INSERT INTO public.conversations(workspace_id,agent_id,contact_id,channel_account_id,status,metadata)
    VALUES(cfg.workspace_id,cfg.agent_id,visitor_contact,cfg.channel_account_id,'open',
      jsonb_build_object('source','hosted_live_chat'))
    RETURNING id INTO visitor_conversation;
  END IF;

  INSERT INTO public.webchat_sessions(workspace_id,config_id,conversation_id,contact_id,
    visitor_token_hash,origin,status,expires_at)
  VALUES(cfg.workspace_id,cfg.id,visitor_conversation,visitor_contact,p_visitor_token_hash,p_origin,'active',now()+interval '7 days');

  RETURN QUERY SELECT cfg.workspace_id,cfg.id,cfg.agent_id,visitor_conversation,visitor_contact,
    cfg.display_name,cfg.welcome_message,cfg.accent_color,cfg.locale;
END;
$fn$;

CREATE OR REPLACE FUNCTION public.append_public_webchat_message(
  p_visitor_token_hash text,p_origin text,p_ip_hash text,p_content text,p_client_message_id text
)
RETURNS TABLE(workspace_id uuid,agent_id uuid,conversation_id uuid,contact_id uuid,message_id uuid,should_respond boolean,actor_user_id uuid)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path=pg_catalog,public
AS $fn$
DECLARE
  s public.webchat_sessions%ROWTYPE;
  cfg public.webchat_configs%ROWTYPE;
  prior uuid;
  new_message uuid;
  conversation_status text;
BEGIN
  SELECT * INTO s FROM public.webchat_sessions
   WHERE visitor_token_hash=p_visitor_token_hash AND status='active' AND expires_at>now()
   LIMIT 1;
  IF NOT FOUND THEN RETURN; END IF;
  SELECT * INTO cfg FROM public.webchat_configs c
   WHERE c.id=s.config_id AND c.workspace_id=s.workspace_id AND c.is_enabled=true
     AND p_origin=s.origin AND p_origin=ANY(c.allowed_origins)
     AND EXISTS (SELECT 1 FROM public.agents a WHERE a.workspace_id=s.workspace_id AND a.id=c.agent_id AND a.status='active' AND a.deleted_at IS NULL)
   LIMIT 1;
  IF NOT FOUND THEN RETURN; END IF;
  IF p_content IS NULL OR length(p_content)<1 OR length(p_content)>4000 OR p_client_message_id IS NULL
     OR length(p_client_message_id)<8 OR length(p_client_message_id)>100 THEN RETURN; END IF;
  IF NOT public.consume_webchat_rate_limit(p_ip_hash,20) THEN
    RAISE EXCEPTION 'rate_limited' USING ERRCODE='P0001';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext(s.id::text),hashtext(p_client_message_id));
  SELECT message_id INTO prior FROM public.webchat_message_receipts
   WHERE session_id=s.id AND client_message_id=p_client_message_id;
  IF prior IS NOT NULL THEN
    RETURN QUERY SELECT s.workspace_id,cfg.agent_id,s.conversation_id,s.contact_id,prior,false,
      (SELECT wm.user_id FROM public.workspace_members wm WHERE wm.workspace_id=s.workspace_id AND wm.role='owner' AND wm.status='active' ORDER BY wm.created_at NULLS LAST LIMIT 1);
    RETURN;
  END IF;

  UPDATE public.webchat_sessions SET message_count=message_count+1,last_seen_at=now(),
    expires_at=now()+interval '7 days'
   WHERE id=s.id AND message_count<10000;
  IF NOT FOUND THEN RETURN; END IF;

  INSERT INTO public.messages(workspace_id,conversation_id,direction,sender_type,content,status,metadata)
  VALUES(s.workspace_id,s.conversation_id,'inbound','contact',p_content,'received',
    jsonb_build_object('channel','webchat','client_message_id',p_client_message_id))
  RETURNING id INTO new_message;
  INSERT INTO public.webchat_message_receipts(workspace_id,session_id,client_message_id,message_id)
  VALUES(s.workspace_id,s.id,p_client_message_id,new_message);
  UPDATE public.conversations SET last_message_at=now(),updated_at=now()
   WHERE workspace_id=s.workspace_id AND id=s.conversation_id;
  SELECT status INTO conversation_status FROM public.conversations
   WHERE workspace_id=s.workspace_id AND id=s.conversation_id;
  RETURN QUERY SELECT s.workspace_id,cfg.agent_id,s.conversation_id,s.contact_id,new_message,
    (conversation_status='open'),
    (SELECT wm.user_id FROM public.workspace_members wm WHERE wm.workspace_id=s.workspace_id AND wm.role='owner' AND wm.status='active' ORDER BY wm.created_at NULLS LAST LIMIT 1);
END;
$fn$;

CREATE OR REPLACE FUNCTION public.read_public_webchat_messages(
  p_visitor_token_hash text,p_origin text,p_after timestamptz,p_limit integer DEFAULT 50
)
RETURNS TABLE(id uuid,direction text,sender_type text,content text,status text,created_at timestamptz,client_message_id text)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path=pg_catalog,public
AS $fn$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.webchat_sessions s
      JOIN public.webchat_configs c ON c.workspace_id=s.workspace_id AND c.id=s.config_id
     WHERE s.visitor_token_hash=p_visitor_token_hash AND s.status='active'
       AND s.expires_at>now() AND c.is_enabled=true
       AND s.origin=p_origin AND p_origin=ANY(c.allowed_origins)
  ) THEN RETURN; END IF;
  IF NOT public.consume_webchat_rate_limit(p_visitor_token_hash,60) THEN
    RAISE EXCEPTION 'rate_limited' USING ERRCODE='P0001';
  END IF;
  RETURN QUERY
  SELECT m.id,m.direction,m.sender_type,m.content,m.status,m.created_at,m.metadata->>'client_message_id'
    FROM public.webchat_sessions s
    JOIN public.webchat_configs c ON c.workspace_id=s.workspace_id AND c.id=s.config_id
    JOIN public.messages m ON m.workspace_id=s.workspace_id AND m.conversation_id=s.conversation_id
   WHERE s.visitor_token_hash=p_visitor_token_hash AND s.status='active'
     AND s.expires_at>now() AND c.is_enabled=true
     AND s.origin=p_origin AND p_origin=ANY(c.allowed_origins)
     AND m.direction IN ('inbound','outbound','system')
     AND (p_after IS NULL OR m.created_at>p_after)
   ORDER BY m.created_at,m.id
   LIMIT greatest(1,least(coalesce(p_limit,50),100));
END;
$fn$;

CREATE OR REPLACE FUNCTION public.get_public_webchat_status(
  p_visitor_token_hash text,p_origin text
)
RETURNS TABLE(conversation_status text,handoff_active boolean)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path=pg_catalog,public
AS $fn$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.webchat_sessions s
      JOIN public.webchat_configs c ON c.workspace_id=s.workspace_id AND c.id=s.config_id
     WHERE s.visitor_token_hash=p_visitor_token_hash AND s.status='active'
       AND s.expires_at>now() AND c.is_enabled=true
       AND s.origin=p_origin AND p_origin=ANY(c.allowed_origins)
  ) THEN RETURN; END IF;
  IF NOT public.consume_webchat_rate_limit(p_visitor_token_hash,60) THEN
    RAISE EXCEPTION 'rate_limited' USING ERRCODE='P0001';
  END IF;
  RETURN QUERY
  SELECT co.status,(co.status='handed_off')
    FROM public.webchat_sessions s
    JOIN public.webchat_configs c ON c.workspace_id=s.workspace_id AND c.id=s.config_id
    JOIN public.conversations co ON co.workspace_id=s.workspace_id AND co.id=s.conversation_id
   WHERE s.visitor_token_hash=p_visitor_token_hash AND s.status='active'
     AND s.expires_at>now() AND c.is_enabled=true
     AND s.origin=p_origin AND p_origin=ANY(c.allowed_origins)
   LIMIT 1;
END;
$fn$;

REVOKE ALL ON FUNCTION public.consume_webchat_rate_limit(text,integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.get_public_webchat_config(text,text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.create_public_webchat_session(text,text,text,text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.append_public_webchat_message(text,text,text,text,text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.read_public_webchat_messages(text,text,timestamptz,integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.get_public_webchat_status(text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_public_webchat_config(text,text) TO aiw_app;
GRANT EXECUTE ON FUNCTION public.create_public_webchat_session(text,text,text,text) TO aiw_app;
GRANT EXECUTE ON FUNCTION public.append_public_webchat_message(text,text,text,text,text) TO aiw_app;
GRANT EXECUTE ON FUNCTION public.read_public_webchat_messages(text,text,timestamptz,integer) TO aiw_app;
GRANT EXECUTE ON FUNCTION public.get_public_webchat_status(text,text) TO aiw_app;

COMMIT;
