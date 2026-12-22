-- PREVIEW-ONLY runtime role hardening.
-- Run after creating aiw_runtime with read_write access scoped to neondb.public.
-- The role must inherit aiw_app so tenant RLS policies apply.
-- Do not use this role or this script for Production.
GRANT aiw_app TO aiw_runtime;
REVOKE ALL ON TABLE public.voice_call_events FROM aiw_runtime;
REVOKE ALL ON TABLE public.voice_call_events FROM PUBLIC;
