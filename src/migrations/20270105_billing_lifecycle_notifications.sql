-- Durable, tenant-scoped in-app notices for trial deadlines and payment recovery.
BEGIN;

CREATE TABLE IF NOT EXISTS public.billing_notifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  subscription_id uuid NOT NULL REFERENCES public.subscriptions(id) ON DELETE CASCADE,
  dedupe_key text NOT NULL,
  notice_type text NOT NULL CHECK (notice_type IN ('trial_3_days','trial_1_day','payment_past_due')),
  title text NOT NULL,
  body text NOT NULL,
  scheduled_for timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  read_at timestamptz,
  CONSTRAINT billing_notifications_workspace_dedupe_key UNIQUE(workspace_id,dedupe_key),
  CONSTRAINT billing_notifications_dedupe_length CHECK (length(dedupe_key) BETWEEN 1 AND 255)
);

CREATE INDEX IF NOT EXISTS idx_billing_notifications_workspace_unread
  ON public.billing_notifications(workspace_id,created_at DESC)
  WHERE read_at IS NULL;

ALTER TABLE public.billing_notifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.billing_notifications FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS billing_notifications_workspace_read ON public.billing_notifications;
CREATE POLICY billing_notifications_workspace_read ON public.billing_notifications
  FOR SELECT
  USING (
    workspace_id::text=current_setting('app.workspace_id',true)
    AND EXISTS (
      SELECT 1 FROM public.workspace_members m
       WHERE m.workspace_id=billing_notifications.workspace_id
         AND m.user_id::text=current_setting('app.user_id',true)
         AND m.status='active'
    )
  );

DROP POLICY IF EXISTS billing_notifications_workspace_mark_read ON public.billing_notifications;
CREATE POLICY billing_notifications_workspace_mark_read ON public.billing_notifications
  FOR UPDATE
  USING (
    workspace_id::text=current_setting('app.workspace_id',true)
    AND EXISTS (
      SELECT 1 FROM public.workspace_members m
       WHERE m.workspace_id=billing_notifications.workspace_id
         AND m.user_id::text=current_setting('app.user_id',true)
         AND m.status='active'
    )
  )
  WITH CHECK (
    workspace_id::text=current_setting('app.workspace_id',true)
    AND EXISTS (
      SELECT 1 FROM public.workspace_members m
       WHERE m.workspace_id=billing_notifications.workspace_id
         AND m.user_id::text=current_setting('app.user_id',true)
         AND m.status='active'
    )
  );

GRANT SELECT,UPDATE ON public.billing_notifications TO aiw_app;
REVOKE INSERT,DELETE,TRUNCATE ON public.billing_notifications FROM aiw_app;

CREATE OR REPLACE FUNCTION public.materialize_billing_notifications()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path=pg_catalog,public
AS $materialize$
DECLARE
  v_count integer := 0;
  v_rows integer := 0;
BEGIN
  INSERT INTO public.billing_notifications
    (workspace_id,subscription_id,dedupe_key,notice_type,title,body,scheduled_for)
  SELECT s.workspace_id,s.id,
         reminder.notice_type || ':' || s.id::text || ':' || s.trial_ends_at::text,
         reminder.notice_type,
         CASE reminder.notice_type
           WHEN 'trial_3_days' THEN 'Your free trial ends in 3 days'
           ELSE 'Your free trial ends tomorrow'
         END,
         CASE reminder.notice_type
           WHEN 'trial_3_days' THEN 'Review your plan and renewal details before your seven-day trial ends.'
           ELSE 'Your trial is scheduled to end tomorrow. Review your payment method or cancel in billing settings.'
         END,
         s.trial_ends_at - reminder.lead_time
    FROM public.subscriptions s
    CROSS JOIN (VALUES
      ('trial_3_days'::text,interval '3 days'),
      ('trial_1_day'::text,interval '1 day')
    ) AS reminder(notice_type,lead_time)
   WHERE s.status='trialing'
     AND s.trial_ends_at IS NOT NULL
     AND s.trial_ends_at > clock_timestamp()
     AND s.trial_ends_at - reminder.lead_time <= clock_timestamp()
  ON CONFLICT(workspace_id,dedupe_key) DO NOTHING;
  GET DIAGNOSTICS v_rows=ROW_COUNT;
  v_count := v_count + v_rows;

  INSERT INTO public.billing_notifications
    (workspace_id,subscription_id,dedupe_key,notice_type,title,body,scheduled_for)
  SELECT s.workspace_id,s.id,
         'payment_past_due:' || s.id::text || ':' || coalesce(s.provider_event_id,s.updated_at::text),
         'payment_past_due',
         'Payment needs attention',
         'Your payment provider reported an overdue payment. Update your payment method in billing settings to avoid service interruption.',
         coalesce(s.provider_event_occurred_at,s.updated_at)
    FROM public.subscriptions s
   WHERE s.status='past_due'
     AND s.provider='paddle'
  ON CONFLICT(workspace_id,dedupe_key) DO NOTHING;
  GET DIAGNOSTICS v_rows=ROW_COUNT;
  v_count := v_count + v_rows;

  RETURN v_count;
END;
$materialize$;

REVOKE ALL ON FUNCTION public.materialize_billing_notifications() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.materialize_billing_notifications() TO aiw_app;

COMMIT;
