-- Prevent duplicate concurrent Paddle checkouts for one workspace.
BEGIN;

CREATE TABLE IF NOT EXISTS public.billing_checkout_attempts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  plan_key text NOT NULL CHECK (plan_key IN ('starter','pro','business')),
  status text NOT NULL DEFAULT 'creating'
    CHECK (status IN ('creating','ready','paid','failed','expired')),
  provider_transaction_id text,
  expires_at timestamptz NOT NULL DEFAULT now() + interval '15 minutes',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT billing_checkout_attempts_provider_transaction_key UNIQUE(provider_transaction_id)
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_billing_checkout_attempts_one_open_per_workspace
  ON public.billing_checkout_attempts(workspace_id)
  WHERE status IN ('creating','ready');

CREATE INDEX IF NOT EXISTS idx_billing_checkout_attempts_expiry
  ON public.billing_checkout_attempts(expires_at)
  WHERE status IN ('creating','ready');

ALTER TABLE public.billing_checkout_attempts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.billing_checkout_attempts FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS billing_checkout_attempts_owner_admin ON public.billing_checkout_attempts;
CREATE POLICY billing_checkout_attempts_owner_admin
  ON public.billing_checkout_attempts
  USING (
    workspace_id::text=current_setting('app.workspace_id',true)
    AND EXISTS (
      SELECT 1 FROM public.workspace_members m
      WHERE m.workspace_id=billing_checkout_attempts.workspace_id
        AND m.user_id::text=current_setting('app.user_id',true)
        AND m.status='active'
        AND m.role IN ('owner','admin')
    )
  )
  WITH CHECK (
    workspace_id::text=current_setting('app.workspace_id',true)
    AND EXISTS (
      SELECT 1 FROM public.workspace_members m
      WHERE m.workspace_id=billing_checkout_attempts.workspace_id
        AND m.user_id::text=current_setting('app.user_id',true)
        AND m.status='active'
        AND m.role IN ('owner','admin')
    )
  );

GRANT SELECT,INSERT,UPDATE ON public.billing_checkout_attempts TO aiw_app;
REVOKE DELETE,TRUNCATE ON public.billing_checkout_attempts FROM aiw_app;

COMMIT;
