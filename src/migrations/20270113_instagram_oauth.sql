-- One-time, tenant-scoped Instagram Business Login state and token expiry metadata.
BEGIN;

ALTER TABLE public.channel_credentials
  ADD COLUMN IF NOT EXISTS expires_at timestamptz NULL;

CREATE TABLE IF NOT EXISTS public.instagram_oauth_states (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL,
  user_id uuid NOT NULL,
  channel_account_id uuid NOT NULL,
  state_hash char(64) NOT NULL UNIQUE CHECK (state_hash ~ '^[a-f0-9]{64}$'),
  expires_at timestamptz NOT NULL DEFAULT (now() + interval '10 minutes'),
  consumed_at timestamptz NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT instagram_oauth_states_account_fk
    FOREIGN KEY (workspace_id,channel_account_id)
    REFERENCES public.channel_accounts(workspace_id,id) ON DELETE CASCADE,
  CONSTRAINT instagram_oauth_states_member_fk
    FOREIGN KEY (workspace_id,user_id)
    REFERENCES public.workspace_members(workspace_id,user_id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_instagram_oauth_states_expiry
  ON public.instagram_oauth_states(expires_at)
  WHERE consumed_at IS NULL;

ALTER TABLE public.instagram_oauth_states ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.instagram_oauth_states FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS instagram_oauth_states_admin_access ON public.instagram_oauth_states;
CREATE POLICY instagram_oauth_states_admin_access ON public.instagram_oauth_states
  USING (
    workspace_id::text=current_setting('app.workspace_id',true)
    AND user_id::text=current_setting('app.user_id',true)
    AND EXISTS (
      SELECT 1 FROM public.workspace_members m
       WHERE m.workspace_id=instagram_oauth_states.workspace_id
         AND m.user_id::text=current_setting('app.user_id',true)
         AND m.status='active'
         AND m.role IN ('owner','admin')
    )
  )
  WITH CHECK (
    workspace_id::text=current_setting('app.workspace_id',true)
    AND user_id::text=current_setting('app.user_id',true)
    AND EXISTS (
      SELECT 1 FROM public.workspace_members m
       WHERE m.workspace_id=instagram_oauth_states.workspace_id
         AND m.user_id::text=current_setting('app.user_id',true)
         AND m.status='active'
         AND m.role IN ('owner','admin')
    )
  );

GRANT SELECT,INSERT,UPDATE ON public.instagram_oauth_states TO aiw_app;
REVOKE DELETE,TRUNCATE ON public.instagram_oauth_states FROM aiw_app;
GRANT UPDATE (expires_at,updated_at) ON public.channel_credentials TO aiw_app;

COMMIT;
