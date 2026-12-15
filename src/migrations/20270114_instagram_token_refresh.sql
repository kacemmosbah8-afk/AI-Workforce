-- Instagram long-lived token refresh lifecycle. Preview-first; no token plaintext is stored here.
BEGIN;

ALTER TABLE public.channel_credentials
  ADD COLUMN IF NOT EXISTS token_issued_at timestamptz,
  ADD COLUMN IF NOT EXISTS refresh_lease_id uuid,
  ADD COLUMN IF NOT EXISTS refresh_lease_expires_at timestamptz,
  ADD COLUMN IF NOT EXISTS refresh_attempted_at timestamptz,
  ADD COLUMN IF NOT EXISTS refresh_error text;

UPDATE public.channel_credentials
   SET token_issued_at = COALESCE(token_issued_at, updated_at, now())
 WHERE channel_account_id IN (
   SELECT id FROM public.channel_accounts WHERE channel='instagram'
 )
   AND token_issued_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_instagram_credentials_refresh_due
  ON public.channel_credentials(expires_at, refresh_lease_expires_at)
  WHERE expires_at IS NOT NULL;

-- The dedicated platform cron role may read only the encrypted token envelope and
-- Instagram account identity/status. It cannot read conversations, contacts or messages.
-- Do not create the login role from a migration: clean CI databases intentionally omit it.
DO $grant_platform_refresh$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='aiw_platform_admin') THEN
    EXECUTE 'GRANT SELECT (workspace_id, channel_account_id, encrypted_access_token, iv, auth_tag, expires_at, token_issued_at, refresh_lease_id, refresh_lease_expires_at) ON public.channel_credentials TO aiw_platform_admin';
    EXECUTE 'GRANT UPDATE (encrypted_access_token, iv, auth_tag, expires_at, token_issued_at, refresh_lease_id, refresh_lease_expires_at, refresh_attempted_at, refresh_error, updated_at) ON public.channel_credentials TO aiw_platform_admin';
    EXECUTE 'GRANT SELECT (workspace_id, id, channel, external_account_id, status, credential_metadata) ON public.channel_accounts TO aiw_platform_admin';
    EXECUTE 'GRANT UPDATE (status, credential_metadata, connected_at, updated_at) ON public.channel_accounts TO aiw_platform_admin';
    EXECUTE 'GRANT SELECT (workspace_id, channel_account_id) ON public.agent_channels TO aiw_platform_admin';
    EXECUTE 'GRANT UPDATE (is_enabled) ON public.agent_channels TO aiw_platform_admin';
  END IF;
END
$grant_platform_refresh$;

COMMIT;
