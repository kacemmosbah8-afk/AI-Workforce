-- Durable Live Chat AI reply queue with lease recovery and bounded retries.
BEGIN;

CREATE TABLE IF NOT EXISTS public.webchat_reply_queue (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  session_id uuid NOT NULL,
  message_id uuid NOT NULL,
  agent_id uuid NOT NULL,
  conversation_id uuid NOT NULL,
  contact_id uuid NOT NULL,
  status text NOT NULL DEFAULT 'queued'
    CHECK (status IN ('queued','processing','completed','dead')),
  attempt_count integer NOT NULL DEFAULT 0 CHECK (attempt_count BETWEEN 0 AND 8),
  available_at timestamptz NOT NULL DEFAULT now(),
  locked_until timestamptz,
  last_error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT webchat_reply_queue_once UNIQUE(workspace_id,message_id),
  CONSTRAINT webchat_reply_queue_session_fk
    FOREIGN KEY(workspace_id,session_id)
    REFERENCES public.webchat_sessions(workspace_id,id) ON DELETE CASCADE,
  CONSTRAINT webchat_reply_queue_message_fk
    FOREIGN KEY(workspace_id,message_id)
    REFERENCES public.messages(workspace_id,id) ON DELETE CASCADE,
  CONSTRAINT webchat_reply_queue_agent_fk
    FOREIGN KEY(workspace_id,agent_id)
    REFERENCES public.agents(workspace_id,id) ON DELETE RESTRICT,
  CONSTRAINT webchat_reply_queue_conversation_fk
    FOREIGN KEY(workspace_id,conversation_id)
    REFERENCES public.conversations(workspace_id,id) ON DELETE CASCADE,
  CONSTRAINT webchat_reply_queue_contact_fk
    FOREIGN KEY(workspace_id,contact_id)
    REFERENCES public.contacts(workspace_id,id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_webchat_reply_queue_due
  ON public.webchat_reply_queue(status,available_at,created_at)
  WHERE status IN ('queued','processing');

ALTER TABLE public.webchat_reply_queue ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.webchat_reply_queue FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS webchat_reply_queue_workspace_access ON public.webchat_reply_queue;
CREATE POLICY webchat_reply_queue_workspace_access ON public.webchat_reply_queue
  USING (
    workspace_id::text=current_setting('app.workspace_id',true)
    AND EXISTS (
      SELECT 1 FROM public.workspace_members m
       WHERE m.workspace_id=webchat_reply_queue.workspace_id
         AND m.user_id::text=current_setting('app.user_id',true)
         AND m.status='active'
    )
  )
  WITH CHECK (
    workspace_id::text=current_setting('app.workspace_id',true)
    AND EXISTS (
      SELECT 1 FROM public.workspace_members m
       WHERE m.workspace_id=webchat_reply_queue.workspace_id
         AND m.user_id::text=current_setting('app.user_id',true)
         AND m.status='active'
    )
  );

CREATE OR REPLACE FUNCTION public.enqueue_webchat_ai_reply()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path=pg_catalog,public
AS $fn$
DECLARE
  matched_session public.webchat_sessions%ROWTYPE;
  matched_agent uuid;
BEGIN
  IF NEW.direction<>'inbound' OR NEW.sender_type<>'contact'
     OR NEW.metadata->>'channel' IS DISTINCT FROM 'webchat' THEN RETURN NEW; END IF;

  SELECT s.* INTO matched_session
    FROM public.webchat_sessions s
    JOIN public.webchat_configs c
      ON c.workspace_id=s.workspace_id AND c.id=s.config_id
   WHERE s.workspace_id=NEW.workspace_id
     AND s.conversation_id=NEW.conversation_id
     AND s.status='active' AND s.expires_at>now()
     AND c.is_enabled=true
     AND EXISTS (SELECT 1 FROM public.agents a WHERE a.workspace_id=c.workspace_id AND a.id=c.agent_id AND a.status='active' AND a.deleted_at IS NULL)
     AND EXISTS (SELECT 1 FROM public.conversations co WHERE co.workspace_id=NEW.workspace_id AND co.id=NEW.conversation_id AND co.status='open')
   ORDER BY s.last_seen_at DESC
   LIMIT 1;
  IF matched_session.id IS NULL THEN RETURN NEW; END IF;

  SELECT c.agent_id INTO matched_agent
    FROM public.webchat_configs c
   WHERE c.workspace_id=matched_session.workspace_id
     AND c.id=matched_session.config_id
     AND c.is_enabled=true;
  IF matched_agent IS NULL THEN RETURN NEW; END IF;

  INSERT INTO public.webchat_reply_queue
    (workspace_id,session_id,message_id,agent_id,conversation_id,contact_id)
  VALUES
    (NEW.workspace_id,matched_session.id,NEW.id,matched_agent,NEW.conversation_id,matched_session.contact_id)
  ON CONFLICT(workspace_id,message_id) DO NOTHING;
  RETURN NEW;
END;
$fn$;

DROP TRIGGER IF EXISTS messages_enqueue_webchat_ai_reply ON public.messages;
CREATE TRIGGER messages_enqueue_webchat_ai_reply
AFTER INSERT ON public.messages
FOR EACH ROW EXECUTE FUNCTION public.enqueue_webchat_ai_reply();

CREATE OR REPLACE FUNCTION public.claim_due_webchat_replies(p_limit integer DEFAULT 2)
RETURNS TABLE(queue_id uuid,workspace_id uuid,message_id uuid,agent_id uuid,
  conversation_id uuid,contact_id uuid,message_content text,actor_user_id uuid)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path=pg_catalog,public
AS $fn$
BEGIN
  UPDATE public.webchat_sessions
     SET status='expired'
   WHERE status='active' AND expires_at<=clock_timestamp();
  DELETE FROM public.webchat_sessions
   WHERE status IN ('expired','closed','blocked')
     AND expires_at<clock_timestamp()-interval '30 days';
  DELETE FROM public.webchat_reply_queue
   WHERE status IN ('completed','dead') AND updated_at<clock_timestamp()-interval '30 days';

  UPDATE public.webchat_reply_queue
     SET status='dead',locked_until=NULL,last_error='lease_expired_after_max_attempts',
         updated_at=clock_timestamp()
   WHERE status='processing' AND locked_until<=clock_timestamp() AND attempt_count>=8;

  RETURN QUERY
  WITH due AS (
    SELECT q.id FROM public.webchat_reply_queue q
     WHERE q.attempt_count<8
       AND ((q.status='queued' AND q.available_at<=clock_timestamp())
         OR (q.status='processing' AND q.locked_until<=clock_timestamp()))
     ORDER BY q.available_at,q.created_at,q.id
     FOR UPDATE SKIP LOCKED
     LIMIT greatest(1,least(coalesce(p_limit,2),10))
  ), claimed AS (
    UPDATE public.webchat_reply_queue q
       SET status='processing',attempt_count=q.attempt_count+1,
           locked_until=clock_timestamp()+interval '90 seconds',
           updated_at=clock_timestamp()
      FROM due WHERE q.id=due.id
    RETURNING q.id,q.workspace_id,q.message_id,q.agent_id,q.conversation_id,q.contact_id
  )
  SELECT c.id,c.workspace_id,c.message_id,c.agent_id,c.conversation_id,c.contact_id,
         m.content,owner.user_id
    FROM claimed c
    JOIN public.messages m ON m.workspace_id=c.workspace_id AND m.id=c.message_id
    LEFT JOIN LATERAL (
      SELECT wm.user_id FROM public.workspace_members wm
       WHERE wm.workspace_id=c.workspace_id AND wm.role='owner' AND wm.status='active'
       ORDER BY wm.created_at LIMIT 1
    ) owner ON true;
END;
$fn$;

CREATE OR REPLACE FUNCTION public.fail_webchat_reply(p_queue_id uuid,p_error_code text)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path=pg_catalog,public
AS $fn$
DECLARE final_status text;
BEGIN
  UPDATE public.webchat_reply_queue
     SET status=CASE WHEN attempt_count>=8 THEN 'dead' ELSE 'queued' END,
         available_at=clock_timestamp()+make_interval(secs=>least(3600,(15*power(2,least(greatest(attempt_count-1,0),8)))::int)),
         locked_until=NULL,last_error=left(coalesce(p_error_code,'AI_REPLY_FAILED'),80),
         updated_at=clock_timestamp()
   WHERE id=p_queue_id AND status='processing'
   RETURNING status INTO final_status;
  RETURN coalesce(final_status,'missing');
END;
$fn$;

REVOKE ALL ON FUNCTION public.enqueue_webchat_ai_reply() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.claim_due_webchat_replies(integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.fail_webchat_reply(uuid,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.claim_due_webchat_replies(integer) TO aiw_app;
GRANT EXECUTE ON FUNCTION public.fail_webchat_reply(uuid,text) TO aiw_app;
GRANT SELECT,UPDATE ON public.webchat_reply_queue TO aiw_app;
REVOKE INSERT,DELETE,TRUNCATE ON public.webchat_reply_queue FROM aiw_app;

COMMIT;
