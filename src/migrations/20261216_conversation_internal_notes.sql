-- Private, tenant-scoped internal notes for shared Inbox conversations.
BEGIN;

CREATE TABLE IF NOT EXISTS public.conversation_internal_notes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL,
  conversation_id uuid NOT NULL,
  author_user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  content text NOT NULL CHECK (length(btrim(content)) BETWEEN 1 AND 4000),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT conversation_internal_notes_workspace_id_id_key UNIQUE(workspace_id,id),
  CONSTRAINT conversation_internal_notes_conversation_fk
    FOREIGN KEY(workspace_id,conversation_id)
    REFERENCES public.conversations(workspace_id,id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_conversation_internal_notes_thread
  ON public.conversation_internal_notes(workspace_id,conversation_id,created_at,id);

ALTER TABLE public.conversation_internal_notes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.conversation_internal_notes FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS conversation_internal_notes_member_access
  ON public.conversation_internal_notes;
CREATE POLICY conversation_internal_notes_member_access
  ON public.conversation_internal_notes
  USING (
    workspace_id::text=current_setting('app.workspace_id',true)
    AND EXISTS (
      SELECT 1 FROM public.workspace_members m
       WHERE m.workspace_id=conversation_internal_notes.workspace_id
         AND m.user_id::text=current_setting('app.user_id',true)
         AND m.status='active'
    )
  )
  WITH CHECK (
    workspace_id::text=current_setting('app.workspace_id',true)
    AND author_user_id::text=current_setting('app.user_id',true)
    AND EXISTS (
      SELECT 1 FROM public.workspace_members m
       WHERE m.workspace_id=conversation_internal_notes.workspace_id
         AND m.user_id::text=current_setting('app.user_id',true)
         AND m.status='active'
    )
  );

GRANT SELECT,INSERT ON public.conversation_internal_notes TO aiw_app;
REVOKE UPDATE,DELETE,TRUNCATE ON public.conversation_internal_notes FROM aiw_app;

COMMIT;
