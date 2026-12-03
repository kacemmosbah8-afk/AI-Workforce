-- Workspace invitations: hashed, expiring, revocable invitations scoped to one tenant.
-- Apply to a dedicated non-production Neon branch first; never auto-run in production.
BEGIN;

CREATE TABLE IF NOT EXISTS public.workspace_invitations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  email text NOT NULL CHECK (email = lower(btrim(email)) AND length(email) BETWEEN 3 AND 320),
  role text NOT NULL DEFAULT 'member' CHECK (role = 'member'),
  token_hash text NOT NULL UNIQUE CHECK (token_hash ~ '^[a-f0-9]{64}$'),
  invited_by uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  expires_at timestamptz NOT NULL,
  accepted_at timestamptz,
  revoked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT workspace_invitations_workspace_id_id_key UNIQUE (workspace_id,id),
  CONSTRAINT workspace_invitations_terminal_state CHECK (NOT (accepted_at IS NOT NULL AND revoked_at IS NOT NULL))
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_workspace_invitations_pending_email
  ON public.workspace_invitations(workspace_id,email)
  WHERE accepted_at IS NULL AND revoked_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_workspace_invitations_workspace_created
  ON public.workspace_invitations(workspace_id,created_at DESC);

ALTER TABLE public.workspace_invitations ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS workspace_invitations_admin_access ON public.workspace_invitations;
CREATE POLICY workspace_invitations_admin_access ON public.workspace_invitations
  USING (
    workspace_id::text=current_setting('app.workspace_id',true)
    AND EXISTS (
      SELECT 1 FROM public.workspace_members m
      WHERE m.workspace_id=workspace_invitations.workspace_id
        AND m.user_id::text=current_setting('app.user_id',true)
        AND m.status='active' AND m.role IN ('owner','admin')
    )
  )
  WITH CHECK (
    workspace_id::text=current_setting('app.workspace_id',true)
    AND EXISTS (
      SELECT 1 FROM public.workspace_members m
      WHERE m.workspace_id=workspace_invitations.workspace_id
        AND m.user_id::text=current_setting('app.user_id',true)
        AND m.status='active' AND m.role IN ('owner','admin')
    )
  );

GRANT SELECT, INSERT, UPDATE ON public.workspace_invitations TO aiw_app;
REVOKE DELETE, TRUNCATE ON public.workspace_invitations FROM aiw_app;

COMMIT;
