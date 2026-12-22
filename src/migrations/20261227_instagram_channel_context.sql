-- Resolve an enabled Instagram channel to its tenant and assigned AI employee.
BEGIN;
CREATE OR REPLACE FUNCTION public.get_instagram_channel_context(p_account_id text)
RETURNS TABLE(
  workspace_id uuid,
  channel_account_id uuid,
  agent_id uuid,
  owner_user_id uuid
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path=pg_catalog,public
AS $$
  SELECT ca.workspace_id,ca.id,ac.agent_id,w.owner_user_id
    FROM public.channel_accounts ca
    JOIN public.agent_channels ac
      ON ac.workspace_id=ca.workspace_id AND ac.channel_account_id=ca.id AND ac.is_enabled=true
    JOIN public.agents a
      ON a.workspace_id=ac.workspace_id AND a.id=ac.agent_id
     AND a.status='active' AND a.deleted_at IS NULL
    JOIN public.workspaces w ON w.id=ca.workspace_id AND w.deleted_at IS NULL
   WHERE ca.channel='instagram'
     AND ca.external_account_id=p_account_id
     AND ca.status='connected'
   ORDER BY ac.agent_id
   LIMIT 1;
$$;
REVOKE ALL ON FUNCTION public.get_instagram_channel_context(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_instagram_channel_context(text) TO aiw_app;
COMMIT;
