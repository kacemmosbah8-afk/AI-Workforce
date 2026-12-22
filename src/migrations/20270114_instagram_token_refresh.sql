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
    EXECUTE 'REVOKE ALL PRIVILEGES ON ALL TABLES IN SCHEMA public FROM aiw_platform_admin';
    EXECUTE 'REVOKE ALL PRIVILEGES ON ALL SEQUENCES IN SCHEMA public FROM aiw_platform_admin';
    EXECUTE 'REVOKE CREATE ON SCHEMA public FROM aiw_platform_admin';
    EXECUTE 'GRANT USAGE ON SCHEMA public TO aiw_platform_admin';
    -- Preserve the platform-owner provisioning API's narrow read/write surface.
    EXECUTE 'GRANT SELECT (id, name, slug, deleted_at, plan_key, created_at) ON public.workspaces TO aiw_platform_admin';
    EXECUTE 'GRANT SELECT (id, workspace_id, name, status, current_version_id, deleted_at, created_at) ON public.agents TO aiw_platform_admin';
    EXECUTE 'GRANT SELECT (plan_key, limits, is_active) ON public.plans TO aiw_platform_admin';
    EXECUTE 'GRANT SELECT (workspace_id, status) ON public.subscriptions TO aiw_platform_admin';
    EXECUTE 'GRANT SELECT (workspace_id, metric_key, period_start, period_end, quantity) ON public.usage_records TO aiw_platform_admin';
    EXECUTE 'GRANT SELECT (workspace_id, channel, external_account_id, id, status, display_name, credential_metadata, connected_at) ON public.channel_accounts TO aiw_platform_admin';
    EXECUTE 'GRANT INSERT (workspace_id, channel, display_name, external_account_id, status, credential_metadata, connected_at, updated_at) ON public.channel_accounts TO aiw_platform_admin';
    EXECUTE 'GRANT UPDATE (display_name, status, credential_metadata, connected_at, updated_at) ON public.channel_accounts TO aiw_platform_admin';
    EXECUTE 'GRANT SELECT (workspace_id, agent_id, channel_account_id, is_enabled) ON public.agent_channels TO aiw_platform_admin';
    EXECUTE 'GRANT INSERT (workspace_id, agent_id, channel_account_id, is_enabled) ON public.agent_channels TO aiw_platform_admin';
    EXECUTE 'GRANT UPDATE (is_enabled) ON public.agent_channels TO aiw_platform_admin';
    EXECUTE 'GRANT SELECT (workspace_id, provider, external_account_id, status, config, connected_at, updated_at) ON public.integrations TO aiw_platform_admin';
    EXECUTE 'GRANT INSERT (workspace_id, provider, status, external_account_id, config, connected_at) ON public.integrations TO aiw_platform_admin';
    EXECUTE 'GRANT UPDATE (status, config, connected_at, updated_at) ON public.integrations TO aiw_platform_admin';
    EXECUTE 'GRANT INSERT (workspace_id, actor_user_id, action, resource_type, resource_id, metadata) ON public.audit_logs TO aiw_platform_admin';
    EXECUTE 'GRANT SELECT (workspace_id, channel_account_id, encrypted_access_token, iv, auth_tag, expires_at, token_issued_at, refresh_lease_id, refresh_lease_expires_at) ON public.channel_credentials TO aiw_platform_admin';
    EXECUTE 'GRANT UPDATE (encrypted_access_token, iv, auth_tag, expires_at, token_issued_at, refresh_lease_id, refresh_lease_expires_at, refresh_attempted_at, refresh_error, updated_at) ON public.channel_credentials TO aiw_platform_admin';
    EXECUTE 'GRANT SELECT (workspace_id, id, channel, external_account_id, status, credential_metadata) ON public.channel_accounts TO aiw_platform_admin';
    EXECUTE 'GRANT UPDATE (status, credential_metadata, connected_at, updated_at) ON public.channel_accounts TO aiw_platform_admin';
    EXECUTE 'GRANT SELECT (workspace_id, channel_account_id, is_enabled) ON public.agent_channels TO aiw_platform_admin';
    EXECUTE 'GRANT UPDATE (is_enabled) ON public.agent_channels TO aiw_platform_admin';
  END IF;
END
$grant_platform_refresh$;

COMMIT;
