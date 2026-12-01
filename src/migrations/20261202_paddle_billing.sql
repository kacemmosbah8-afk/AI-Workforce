-- AI Workforce billing foundation for Paddle Billing.
-- Safe to apply to dedicated non-production branches before provider credentials exist.

BEGIN;

ALTER TABLE public.plans
  ADD COLUMN IF NOT EXISTS provider_price_id text,
  ADD COLUMN IF NOT EXISTS description text,
  ADD COLUMN IF NOT EXISTS sort_order integer NOT NULL DEFAULT 0;

ALTER TABLE public.subscriptions
  ADD COLUMN IF NOT EXISTS provider_customer_id text,
  ADD COLUMN IF NOT EXISTS provider_price_id text,
  ADD COLUMN IF NOT EXISTS next_billed_at timestamptz,
  ADD COLUMN IF NOT EXISTS last_payment_at timestamptz,
  ADD COLUMN IF NOT EXISTS provider_event_occurred_at timestamptz,
  ADD COLUMN IF NOT EXISTS provider_event_id text;

ALTER TABLE public.subscriptions
  DROP CONSTRAINT IF EXISTS subscriptions_status_check;
ALTER TABLE public.subscriptions
  ADD CONSTRAINT subscriptions_status_check
  CHECK (status IN ('trialing','active','past_due','paused','cancelled','expired'));

CREATE UNIQUE INDEX IF NOT EXISTS idx_subscriptions_provider_subscription_id
  ON public.subscriptions(provider,provider_subscription_id)
  WHERE provider_subscription_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.billing_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  provider text NOT NULL CHECK (provider IN ('paddle')),
  provider_event_id text NOT NULL,
  event_type text NOT NULL,
  status text NOT NULL DEFAULT 'received'
    CHECK (status IN ('received','processed','failed','ignored')),
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  last_error text,
  received_at timestamptz NOT NULL DEFAULT now(),
  processed_at timestamptz,
  CONSTRAINT billing_events_provider_event_key UNIQUE (provider,provider_event_id),
  CONSTRAINT billing_events_payload_object_check CHECK (jsonb_typeof(payload)='object')
);

CREATE TABLE IF NOT EXISTS public.billing_transactions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  provider text NOT NULL CHECK (provider IN ('paddle')),
  provider_transaction_id text NOT NULL,
  provider_subscription_id text,
  provider_customer_id text,
  status text NOT NULL CHECK (status IN ('draft','ready','billed','paid','completed','failed','past_due','cancelled','refunded','reversed')),
  currency_code char(3),
  subtotal_amount numeric(18,6),
  tax_amount numeric(18,6),
  total_amount numeric(18,6),
  invoice_number text,
  invoice_url text,
  receipt_url text,
  billed_at timestamptz,
  completed_at timestamptz,
  provider_event_occurred_at timestamptz,
  provider_event_id text,
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT billing_transactions_provider_id_key UNIQUE(provider,provider_transaction_id),
  CONSTRAINT billing_transactions_payload_object_check CHECK (jsonb_typeof(payload)='object')
);

CREATE INDEX IF NOT EXISTS idx_billing_transactions_workspace_created
  ON public.billing_transactions(workspace_id,created_at DESC);
CREATE INDEX IF NOT EXISTS idx_billing_transactions_subscription
  ON public.billing_transactions(provider_subscription_id)
  WHERE provider_subscription_id IS NOT NULL;

ALTER TABLE public.billing_transactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.billing_transactions FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS billing_transactions_workspace_access ON public.billing_transactions;
CREATE POLICY billing_transactions_workspace_access ON public.billing_transactions
  USING (
    workspace_id::text=current_setting('app.workspace_id',true)
    AND EXISTS (
      SELECT 1 FROM public.workspace_members m
      WHERE m.workspace_id=billing_transactions.workspace_id
        AND m.user_id::text=current_setting('app.user_id',true)
        AND m.status='active'
    )
  )
  WITH CHECK (
    workspace_id::text=current_setting('app.workspace_id',true)
    AND EXISTS (
      SELECT 1 FROM public.workspace_members m
      WHERE m.workspace_id=billing_transactions.workspace_id
        AND m.user_id::text=current_setting('app.user_id',true)
        AND m.status='active'
    )
  );

GRANT SELECT,INSERT,UPDATE ON public.billing_transactions TO aiw_app;
REVOKE DELETE,TRUNCATE ON public.billing_transactions FROM aiw_app;

CREATE INDEX IF NOT EXISTS idx_billing_events_workspace_received
  ON public.billing_events(workspace_id,received_at DESC);
CREATE INDEX IF NOT EXISTS idx_billing_events_failed
  ON public.billing_events(status,received_at)
  WHERE status='failed';

DROP POLICY IF EXISTS workspaces_owner_admin_update ON public.workspaces;
CREATE POLICY workspaces_owner_admin_update ON public.workspaces
  FOR UPDATE
  USING (
    id::text=current_setting('app.workspace_id',true)
    AND EXISTS (
      SELECT 1 FROM public.workspace_members m
      WHERE m.workspace_id=workspaces.id
        AND m.user_id::text=current_setting('app.user_id',true)
        AND m.status='active'
        AND m.role IN ('owner','admin')
    )
  )
  WITH CHECK (
    id::text=current_setting('app.workspace_id',true)
    AND EXISTS (
      SELECT 1 FROM public.workspace_members m
      WHERE m.workspace_id=workspaces.id
        AND m.user_id::text=current_setting('app.user_id',true)
        AND m.status='active'
        AND m.role IN ('owner','admin')
    )
  );

ALTER TABLE public.billing_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.billing_events FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS billing_events_workspace_access ON public.billing_events;
CREATE POLICY billing_events_workspace_access ON public.billing_events
  USING (
    workspace_id::text=current_setting('app.workspace_id',true)
    AND EXISTS (
      SELECT 1 FROM public.workspace_members m
      WHERE m.workspace_id=billing_events.workspace_id
        AND m.user_id::text=current_setting('app.user_id',true)
        AND m.status='active'
    )
  )
  WITH CHECK (
    workspace_id::text=current_setting('app.workspace_id',true)
    AND EXISTS (
      SELECT 1 FROM public.workspace_members m
      WHERE m.workspace_id=billing_events.workspace_id
        AND m.user_id::text=current_setting('app.user_id',true)
        AND m.status='active'
    )
  );

GRANT SELECT,INSERT,UPDATE ON public.billing_events TO aiw_app;
REVOKE DELETE,TRUNCATE ON public.billing_events FROM aiw_app;

CREATE OR REPLACE FUNCTION public.resolve_paddle_subscription_workspace(p_subscription_id text)
RETURNS TABLE(workspace_id uuid,owner_user_id uuid)
LANGUAGE sql
SECURITY DEFINER
SET search_path=pg_catalog,public
AS $$
  SELECT s.workspace_id,w.owner_user_id
    FROM public.subscriptions s
    JOIN public.workspaces w ON w.id=s.workspace_id
   WHERE s.provider='paddle'
     AND s.provider_subscription_id=p_subscription_id
   LIMIT 1
$$;

REVOKE ALL ON FUNCTION public.resolve_paddle_subscription_workspace(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.resolve_paddle_subscription_workspace(text) TO aiw_app;

GRANT SELECT ON public.plans TO aiw_app;
GRANT SELECT ON public.subscriptions TO aiw_app;
GRANT INSERT,UPDATE ON public.subscriptions TO aiw_app;

INSERT INTO public.plans
  (plan_key,name,description,price_minor,currency,billing_interval,limits,features,is_active,sort_order)
VALUES
  ('free','Free','A safe starting point for testing an AI workforce.',0,'USD','month',
   '{"active_agents":1,"ai_requests_per_month":250,"ai_tokens_per_month":100000,"whatsapp_messages_per_month":250,"knowledge_storage_bytes":52428800,"workflow_runs_per_month":100,"voice_minutes_per_month":0,"team_members":1,"channels":1}'::jsonb,
   '{"ai_employees":true,"shared_inbox":true,"crm":true,"basic_automation":true,"analytics":true,"voice":false,"advanced_automation":false}'::jsonb,true,0),
  ('starter','Starter','For small teams automating everyday customer work.',0,'USD','month',
   '{"active_agents":5,"ai_requests_per_month":5000,"ai_tokens_per_month":2000000,"whatsapp_messages_per_month":3000,"knowledge_storage_bytes":1073741824,"workflow_runs_per_month":1000,"voice_minutes_per_month":500,"team_members":5,"channels":3}'::jsonb,
   '{"ai_employees":true,"shared_inbox":true,"crm":true,"basic_automation":true,"analytics":true,"voice":true,"advanced_automation":false}'::jsonb,true,1),
  ('pro','Pro','For growing teams coordinating multiple AI employees and channels.',0,'USD','month',
   '{"active_agents":20,"ai_requests_per_month":25000,"ai_tokens_per_month":10000000,"whatsapp_messages_per_month":20000,"knowledge_storage_bytes":5368709120,"workflow_runs_per_month":10000,"voice_minutes_per_month":3000,"team_members":20,"channels":10}'::jsonb,
   '{"ai_employees":true,"shared_inbox":true,"crm":true,"basic_automation":true,"analytics":true,"voice":true,"advanced_automation":true,"team_roles":true}'::jsonb,true,2),
  ('business','Business','For larger operations with advanced controls and higher capacity.',0,'USD','month',
   '{"active_agents":100,"ai_requests_per_month":100000,"ai_tokens_per_month":50000000,"whatsapp_messages_per_month":100000,"knowledge_storage_bytes":21474836480,"workflow_runs_per_month":50000,"voice_minutes_per_month":15000,"team_members":100,"channels":50}'::jsonb,
   '{"ai_employees":true,"shared_inbox":true,"crm":true,"basic_automation":true,"analytics":true,"voice":true,"advanced_automation":true,"team_roles":true,"priority_support":true,"audit_exports":true}'::jsonb,true,3)
ON CONFLICT (plan_key) DO UPDATE
SET description=excluded.description,
    limits=excluded.limits,
    features=excluded.features,
    sort_order=excluded.sort_order,
    is_active=true;

COMMIT;
