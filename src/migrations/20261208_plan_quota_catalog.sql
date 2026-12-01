-- Complete the plan catalog keys consumed by server-side quota enforcement.
BEGIN;

UPDATE public.plans
   SET limits = limits || CASE plan_key
     WHEN 'free' THEN '{"max_workflows":3}'::jsonb
     WHEN 'starter' THEN '{"max_workflows":10}'::jsonb
     WHEN 'pro' THEN '{"max_workflows":50}'::jsonb
     WHEN 'business' THEN '{"max_workflows":200}'::jsonb
     ELSE '{}'::jsonb
   END,
       updated_at = now()
 WHERE plan_key IN ('free','starter','pro','business');

DO $$
DECLARE
  missing text[];
BEGIN
  SELECT array_agg(p.plan_key)
    INTO missing
    FROM public.plans p
   WHERE p.plan_key IN ('free','starter','pro','business')
     AND (p.limits->>'max_workflows') IS NULL;
  IF missing IS NOT NULL THEN
    RAISE EXCEPTION 'Workflow quota missing from plan catalog: %', missing;
  END IF;
END;
$$;

COMMIT;
