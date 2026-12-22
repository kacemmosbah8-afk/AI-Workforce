-- Durable email delivery for billing notices. Delivery is owner-only and provider-backed.
BEGIN;

ALTER TABLE public.billing_notifications
  ADD COLUMN IF NOT EXISTS email_status text NOT NULL DEFAULT 'pending'
    CHECK (email_status IN ('pending','processing','sent','failed')),
  ADD COLUMN IF NOT EXISTS email_attempt_count integer NOT NULL DEFAULT 0
    CHECK (email_attempt_count >= 0),
  ADD COLUMN IF NOT EXISTS email_next_attempt_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN IF NOT EXISTS email_processing_started_at timestamptz,
  ADD COLUMN IF NOT EXISTS email_sent_at timestamptz,
  ADD COLUMN IF NOT EXISTS email_last_error_code text;

CREATE INDEX IF NOT EXISTS idx_billing_notifications_email_due
  ON public.billing_notifications(email_next_attempt_at,scheduled_for)
  WHERE email_status IN ('pending','processing');

CREATE OR REPLACE FUNCTION public.claim_billing_notification_emails(p_limit integer DEFAULT 20)
RETURNS TABLE(notification_id uuid,recipient_email text,title text,body text,dedupe_key text)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path=pg_catalog,public
AS $claim$
BEGIN
  UPDATE public.billing_notifications
     SET email_status='pending',email_processing_started_at=NULL,
         email_next_attempt_at=clock_timestamp()
   WHERE email_status='processing'
     AND email_processing_started_at < clock_timestamp()-interval '10 minutes';

  RETURN QUERY
  WITH candidates AS (
    SELECT n.id,lower(p.email) AS email
      FROM public.billing_notifications n
      JOIN public.workspaces w ON w.id=n.workspace_id AND w.deleted_at IS NULL
      JOIN public.profiles p ON p.id=w.owner_user_id
     WHERE n.email_status='pending'
       AND n.email_next_attempt_at<=clock_timestamp()
       AND p.email IS NOT NULL AND length(trim(p.email)) BETWEEN 5 AND 320
     ORDER BY n.scheduled_for,n.created_at
     LIMIT least(greatest(coalesce(p_limit,20),1),50)
     FOR UPDATE OF n SKIP LOCKED
  ), claimed AS (
    UPDATE public.billing_notifications n
       SET email_status='processing',
           email_attempt_count=n.email_attempt_count+1,
           email_processing_started_at=clock_timestamp(),
           email_last_error_code=NULL
      FROM candidates c
     WHERE n.id=c.id
     RETURNING n.id,c.email,n.title,n.body,n.dedupe_key
  )
  SELECT claimed.id,claimed.email,claimed.title,claimed.body,claimed.dedupe_key
    FROM claimed;
END;
$claim$;

CREATE OR REPLACE FUNCTION public.complete_billing_notification_email(p_id uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path=pg_catalog,public
AS $complete$
DECLARE v_count integer;
BEGIN
  UPDATE public.billing_notifications
     SET email_status='sent',email_sent_at=clock_timestamp(),
         email_processing_started_at=NULL,email_last_error_code=NULL
   WHERE id=p_id AND email_status='processing';
  GET DIAGNOSTICS v_count=ROW_COUNT;
  RETURN v_count=1;
END;
$complete$;

CREATE OR REPLACE FUNCTION public.retry_billing_notification_email(p_id uuid,p_error_code text)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path=pg_catalog,public
AS $retry$
DECLARE v_status text;
BEGIN
  UPDATE public.billing_notifications
     SET email_status=CASE WHEN email_attempt_count>=5 THEN 'failed' ELSE 'pending' END,
         email_processing_started_at=NULL,
         email_next_attempt_at=clock_timestamp()+make_interval(mins => least(360,5*power(2,greatest(email_attempt_count-1,0))::integer)),
         email_last_error_code=CASE WHEN p_error_code IN ('resend_rejected','resend_rate_limited','resend_network_error') THEN p_error_code ELSE 'delivery_failed' END
   WHERE id=p_id AND email_status='processing'
   RETURNING email_status INTO v_status;
  RETURN coalesce(v_status,'not_processing');
END;
$retry$;

REVOKE ALL ON FUNCTION public.claim_billing_notification_emails(integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.complete_billing_notification_email(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.retry_billing_notification_email(uuid,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.claim_billing_notification_emails(integer) TO aiw_app;
GRANT EXECUTE ON FUNCTION public.complete_billing_notification_email(uuid) TO aiw_app;
GRANT EXECUTE ON FUNCTION public.retry_billing_notification_email(uuid,text) TO aiw_app;

COMMIT;
