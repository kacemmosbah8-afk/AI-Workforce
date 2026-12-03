-- A single shared outbound-message allowance caps spend across WhatsApp,
-- Instagram and email rather than allowing channel-by-channel quota bypasses.
BEGIN;

UPDATE public.plans
   SET limits = limits || jsonb_build_object(
     'outbound_messages_per_month',
     coalesce((limits->>'whatsapp_messages_per_month')::bigint,0)
   )
 WHERE plan_key IN ('free','starter','pro','business');


-- Preserve current-month usage accumulated before the shared counter existed.
INSERT INTO public.usage_records
  (workspace_id,metric_key,quantity,unit,period_start,period_end,metadata)
SELECT u.workspace_id,'outbound_messages',sum(u.quantity),'message',
       u.period_start,u.period_end,
       jsonb_build_object('source','channel_usage_backfill','backfilled_at',now())
  FROM public.usage_records u
 WHERE u.metric_key IN ('whatsapp_messages','instagram_messages','email_messages')
   AND u.period_start=date_trunc('month',now())
   AND u.period_end=date_trunc('month',now())+interval '1 month'
   AND NOT EXISTS (
     SELECT 1 FROM public.usage_records existing
      WHERE existing.workspace_id=u.workspace_id
        AND existing.metric_key='outbound_messages'
        AND existing.period_start=u.period_start
        AND existing.period_end=u.period_end
   )
 GROUP BY u.workspace_id,u.period_start,u.period_end;

DO $quota$
DECLARE
  missing text[];
BEGIN
  SELECT array_agg(plan_key)
    INTO missing
    FROM public.plans
   WHERE plan_key IN ('free','starter','pro','business')
     AND (limits->>'outbound_messages_per_month') IS NULL;
  IF missing IS NOT NULL THEN
    RAISE EXCEPTION 'Shared outbound message quota missing for plans: %', missing;
  END IF;
END;
$quota$;

COMMIT;
