-- Secret, revocable, read-only calendar subscriptions for external calendar clients.
BEGIN;

CREATE TABLE IF NOT EXISTS public.calendar_feed_tokens (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  created_by uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  token_hash char(64) NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz NULL,
  last_accessed_at timestamptz NULL,
  CONSTRAINT calendar_feed_tokens_workspace_hash_unique UNIQUE(workspace_id,token_hash)
);

CREATE INDEX IF NOT EXISTS idx_calendar_feed_tokens_active
  ON public.calendar_feed_tokens(workspace_id,created_at DESC)
  WHERE revoked_at IS NULL;

ALTER TABLE public.calendar_feed_tokens ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS calendar_feed_tokens_member_access ON public.calendar_feed_tokens;
DROP POLICY IF EXISTS calendar_feed_tokens_select ON public.calendar_feed_tokens;
DROP POLICY IF EXISTS calendar_feed_tokens_insert ON public.calendar_feed_tokens;
DROP POLICY IF EXISTS calendar_feed_tokens_update ON public.calendar_feed_tokens;

CREATE POLICY calendar_feed_tokens_select ON public.calendar_feed_tokens
  FOR SELECT USING (
    workspace_id::text=current_setting('app.workspace_id',true)
    AND EXISTS (
      SELECT 1 FROM public.workspace_members m
       WHERE m.workspace_id=calendar_feed_tokens.workspace_id
         AND m.user_id::text=current_setting('app.user_id',true)
         AND m.status='active'
         AND m.role IN ('owner','admin')
    )
  );

CREATE POLICY calendar_feed_tokens_insert ON public.calendar_feed_tokens
  FOR INSERT WITH CHECK (
    workspace_id::text=current_setting('app.workspace_id',true)
    AND created_by::text=current_setting('app.user_id',true)
    AND EXISTS (
      SELECT 1 FROM public.workspace_members m
       WHERE m.workspace_id=calendar_feed_tokens.workspace_id
         AND m.user_id::text=current_setting('app.user_id',true)
         AND m.status='active'
         AND m.role IN ('owner','admin')
    )
  );

CREATE POLICY calendar_feed_tokens_update ON public.calendar_feed_tokens
  FOR UPDATE
  USING (
    workspace_id::text=current_setting('app.workspace_id',true)
    AND EXISTS (
      SELECT 1 FROM public.workspace_members m
       WHERE m.workspace_id=calendar_feed_tokens.workspace_id
         AND m.user_id::text=current_setting('app.user_id',true)
         AND m.status='active'
         AND m.role IN ('owner','admin')
    )
  )
  WITH CHECK (
    workspace_id::text=current_setting('app.workspace_id',true)
    AND EXISTS (
      SELECT 1 FROM public.workspace_members m
       WHERE m.workspace_id=calendar_feed_tokens.workspace_id
         AND m.user_id::text=current_setting('app.user_id',true)
         AND m.status='active'
         AND m.role IN ('owner','admin')
    )
  );

GRANT SELECT,INSERT,UPDATE ON public.calendar_feed_tokens TO aiw_app;
REVOKE DELETE,TRUNCATE ON public.calendar_feed_tokens FROM aiw_app;

CREATE OR REPLACE FUNCTION public.resolve_calendar_feed_token(p_token_hash text)
RETURNS TABLE(workspace_id uuid, created_by uuid)
LANGUAGE sql
SECURITY DEFINER
SET search_path=pg_catalog,public
AS $$
  SELECT t.workspace_id,t.created_by
    FROM public.calendar_feed_tokens t
    JOIN public.workspace_members m
      ON m.workspace_id=t.workspace_id
     AND m.user_id=t.created_by
     AND m.status='active'
     AND m.role IN ('owner','admin')
   WHERE t.token_hash=p_token_hash
     AND t.revoked_at IS NULL
   LIMIT 1;
$$;

REVOKE ALL ON FUNCTION public.resolve_calendar_feed_token(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.resolve_calendar_feed_token(text) TO aiw_app;

COMMIT;
