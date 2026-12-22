-- Persist the selected recurring interval and the end of a verified trial.
BEGIN;

ALTER TABLE public.subscriptions
  ADD COLUMN IF NOT EXISTS billing_interval text NOT NULL DEFAULT 'month',
  ADD COLUMN IF NOT EXISTS trial_ends_at timestamptz;

ALTER TABLE public.subscriptions
  DROP CONSTRAINT IF EXISTS subscriptions_billing_interval_check;
ALTER TABLE public.subscriptions
  ADD CONSTRAINT subscriptions_billing_interval_check
  CHECK (billing_interval IN ('month','year'));

ALTER TABLE public.billing_checkout_attempts
  ADD COLUMN IF NOT EXISTS billing_interval text NOT NULL DEFAULT 'month';

ALTER TABLE public.billing_checkout_attempts
  DROP CONSTRAINT IF EXISTS billing_checkout_attempts_billing_interval_check;
ALTER TABLE public.billing_checkout_attempts
  ADD CONSTRAINT billing_checkout_attempts_billing_interval_check
  CHECK (billing_interval IN ('month','year'));

CREATE INDEX IF NOT EXISTS idx_subscriptions_trial_ends_at
  ON public.subscriptions(trial_ends_at)
  WHERE status='trialing' AND trial_ends_at IS NOT NULL;

COMMIT;
