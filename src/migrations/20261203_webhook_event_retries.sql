-- Durable retry metadata for provider webhook processing.
BEGIN;

ALTER TABLE public.webhook_events
  ADD COLUMN IF NOT EXISTS attempt_count integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS processing_started_at timestamptz,
  ADD COLUMN IF NOT EXISTS next_attempt_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN IF NOT EXISTS last_error text;

ALTER TABLE public.webhook_events
  DROP CONSTRAINT IF EXISTS webhook_events_status_check;
ALTER TABLE public.webhook_events
  ADD CONSTRAINT webhook_events_status_check
  CHECK (status IN ('received','processing','processed','failed','ignored','dead_letter'));

CREATE INDEX IF NOT EXISTS idx_webhook_events_retry_queue
  ON public.webhook_events(status,next_attempt_at,received_at)
  WHERE status IN ('received','failed');

COMMIT;
