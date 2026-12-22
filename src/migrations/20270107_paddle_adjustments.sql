-- Preserve Paddle refunds, credits and disputes as separate financial adjustment records.
BEGIN;

CREATE TABLE IF NOT EXISTS public.billing_adjustments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  provider text NOT NULL CHECK (provider='paddle'),
  provider_adjustment_id text NOT NULL,
  provider_transaction_id text NOT NULL,
  provider_subscription_id text,
  provider_customer_id text,
  action text NOT NULL CHECK (action IN ('credit','credit_reverse','refund','chargeback','chargeback_reverse','chargeback_warning','chargeback_warning_reverse')),
  status text NOT NULL CHECK (status IN ('pending_approval','approved','rejected','reversed')),
  reason text,
  currency_code char(3),
  total_amount numeric(18,6),
  totals jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(totals)='object'),
  items jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(items)='array'),
  provider_event_occurred_at timestamptz,
  provider_event_id text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT billing_adjustments_provider_id_key UNIQUE(provider,provider_adjustment_id)
);

CREATE INDEX IF NOT EXISTS idx_billing_adjustments_workspace_created
  ON public.billing_adjustments(workspace_id,created_at DESC);
CREATE INDEX IF NOT EXISTS idx_billing_adjustments_transaction
  ON public.billing_adjustments(provider_transaction_id);

ALTER TABLE public.billing_adjustments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.billing_adjustments FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS billing_adjustments_workspace_access ON public.billing_adjustments;
CREATE POLICY billing_adjustments_workspace_access ON public.billing_adjustments
  USING (
    workspace_id::text=current_setting('app.workspace_id',true)
    AND EXISTS (
      SELECT 1 FROM public.workspace_members m
       WHERE m.workspace_id=billing_adjustments.workspace_id
         AND m.user_id::text=current_setting('app.user_id',true)
         AND m.status='active'
    )
  )
  WITH CHECK (
    workspace_id::text=current_setting('app.workspace_id',true)
    AND EXISTS (
      SELECT 1 FROM public.workspace_members m
       WHERE m.workspace_id=billing_adjustments.workspace_id
         AND m.user_id::text=current_setting('app.user_id',true)
         AND m.status='active'
    )
  );

GRANT SELECT ON public.billing_adjustments TO aiw_app;
GRANT INSERT,UPDATE ON public.billing_adjustments TO aiw_app;
REVOKE DELETE,TRUNCATE ON public.billing_adjustments FROM aiw_app;

CREATE OR REPLACE FUNCTION public.resolve_paddle_adjustment_workspace(p_transaction_id text,p_subscription_id text)
RETURNS TABLE(workspace_id uuid,owner_user_id uuid)
LANGUAGE sql
SECURITY DEFINER
SET search_path=pg_catalog,public
AS $resolve$
  SELECT w.id,w.owner_user_id
    FROM public.workspaces w
   WHERE w.deleted_at IS NULL
     AND w.id=coalesce(
       (SELECT bt.workspace_id FROM public.billing_transactions bt
         WHERE bt.provider='paddle' AND bt.provider_transaction_id=p_transaction_id LIMIT 1),
       (SELECT s.workspace_id FROM public.subscriptions s
         WHERE s.provider='paddle' AND s.provider_subscription_id=p_subscription_id LIMIT 1)
     )
   LIMIT 1
$resolve$;

REVOKE ALL ON FUNCTION public.resolve_paddle_adjustment_workspace(text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.resolve_paddle_adjustment_workspace(text,text) TO aiw_app;

COMMIT;
