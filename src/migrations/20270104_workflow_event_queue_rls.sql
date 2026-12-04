-- Restrict the internal workflow event queue to the active tenant context for app-role access.
BEGIN;
ALTER TABLE public.workflow_event_queue ENABLE ROW LEVEL SECURITY;
CREATE POLICY workflow_event_queue_workspace_access
  ON public.workflow_event_queue
  FOR ALL TO aiw_app
  USING (
    workspace_id::text = current_setting('app.workspace_id', true)
    AND EXISTS (
      SELECT 1 FROM public.workspace_members m
       WHERE m.workspace_id = workflow_event_queue.workspace_id
         AND m.user_id::text = current_setting('app.user_id', true)
         AND m.status = 'active'
    )
  )
  WITH CHECK (
    workspace_id::text = current_setting('app.workspace_id', true)
    AND EXISTS (
      SELECT 1 FROM public.workspace_members m
       WHERE m.workspace_id = workflow_event_queue.workspace_id
         AND m.user_id::text = current_setting('app.user_id', true)
         AND m.status = 'active'
    )
  );
COMMIT;
