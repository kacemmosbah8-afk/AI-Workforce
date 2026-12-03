-- A single shared outbound-message allowance caps spend across WhatsApp,
-- Instagram and email rather than allowing channel-by-channel quota bypasses.
BEGIN;

UPDATE public.plans
   SET limits = limits || jsonb_build_object(
     'outbound_messages_per_month',
     coalesce((limits->>'whatsapp_messages_per_month')::bigint,0)
   )
 WHERE plan_key IN ('free','starter','pro','business');

DO $$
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
$$;

COMMIT;
