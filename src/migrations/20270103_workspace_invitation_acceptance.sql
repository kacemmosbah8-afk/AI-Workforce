-- Secure, atomic and idempotent workspace invitation redemption.
BEGIN;
ALTER TABLE public.workspace_invitations
  ADD COLUMN IF NOT EXISTS accepted_by uuid REFERENCES public.profiles(id) ON DELETE RESTRICT;
CREATE OR REPLACE FUNCTION public.accept_workspace_invitation(
  p_token_hash text, p_user_id uuid, p_email text, p_full_name text DEFAULT NULL
)
RETURNS TABLE(workspace_id uuid, workspace_name text, workspace_slug text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public
AS $function$
DECLARE
  v_invitation public.workspace_invitations%ROWTYPE;
  v_workspace public.workspaces%ROWTYPE;
  v_existing_status text;
BEGIN
  IF p_token_hash IS NULL OR p_token_hash !~ '^[a-f0-9]{64}$'
     OR p_user_id IS NULL OR p_email IS NULL OR length(trim(p_email))=0 THEN
    RAISE EXCEPTION 'invalid_invitation';
  END IF;
  SELECT * INTO v_invitation FROM public.workspace_invitations
   WHERE token_hash=p_token_hash FOR UPDATE;
  IF NOT FOUND OR v_invitation.revoked_at IS NOT NULL OR v_invitation.expires_at<=now()
     OR lower(v_invitation.email)<>lower(trim(p_email)) THEN
    RAISE EXCEPTION 'invitation_unavailable';
  END IF;
  IF v_invitation.accepted_at IS NOT NULL THEN
    IF v_invitation.accepted_by IS DISTINCT FROM p_user_id THEN
      RAISE EXCEPTION 'invitation_already_accepted';
    END IF;
    SELECT w.id,w.name,w.slug INTO v_workspace FROM public.workspaces w WHERE w.id=v_invitation.workspace_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'workspace_unavailable'; END IF;
    RETURN QUERY SELECT v_workspace.id,v_workspace.name,v_workspace.slug;
    RETURN;
  END IF;
  INSERT INTO public.profiles(id,email,full_name)
  VALUES(p_user_id,lower(trim(p_email)),nullif(trim(p_full_name),''))
  ON CONFLICT(id) DO UPDATE SET email=excluded.email,
    full_name=coalesce(excluded.full_name,public.profiles.full_name),updated_at=now();
  SELECT status INTO v_existing_status FROM public.workspace_members
   WHERE workspace_id=v_invitation.workspace_id AND user_id=p_user_id FOR UPDATE;
  IF v_existing_status='suspended' THEN RAISE EXCEPTION 'membership_suspended'; END IF;
  INSERT INTO public.workspace_members(workspace_id,user_id,role,status)
  VALUES(v_invitation.workspace_id,p_user_id,'member','active')
  ON CONFLICT(workspace_id,user_id) DO UPDATE SET status='active',
    role=CASE WHEN public.workspace_members.role IN ('owner','admin')
              THEN public.workspace_members.role ELSE 'member' END;
  UPDATE public.workspace_invitations SET accepted_at=now(),accepted_by=p_user_id
   WHERE id=v_invitation.id AND accepted_at IS NULL;
  SELECT w.id,w.name,w.slug INTO v_workspace FROM public.workspaces w WHERE w.id=v_invitation.workspace_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'workspace_unavailable'; END IF;
  RETURN QUERY SELECT v_workspace.id,v_workspace.name,v_workspace.slug;
END;
$function$;
REVOKE ALL ON FUNCTION public.accept_workspace_invitation(text,uuid,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.accept_workspace_invitation(text,uuid,text,text) TO aiw_app;
COMMIT;
