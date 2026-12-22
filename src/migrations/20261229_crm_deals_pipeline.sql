-- Workspace-scoped sales opportunities and pipeline.
BEGIN;

CREATE TABLE IF NOT EXISTS public.crm_deals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  contact_id uuid NOT NULL,
  title text NOT NULL CHECK (length(trim(title)) BETWEEN 1 AND 200),
  amount numeric(14,2) NOT NULL DEFAULT 0 CHECK (amount >= 0),
  currency text NOT NULL DEFAULT 'USD' CHECK (currency ~ '^[A-Z]{3}$'),
  stage text NOT NULL DEFAULT 'lead'
    CHECK (stage IN ('lead','qualified','proposal','negotiation','won','lost')),
  probability integer NOT NULL DEFAULT 10 CHECK (probability BETWEEN 0 AND 100),
  expected_close_date date,
  source text CHECK (source IS NULL OR length(source) <= 120),
  notes text CHECK (notes IS NULL OR length(notes) <= 5000),
  owner_user_id uuid,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT crm_deals_workspace_id_id_key UNIQUE(workspace_id,id),
  CONSTRAINT crm_deals_contact_fk
    FOREIGN KEY(workspace_id,contact_id)
    REFERENCES public.contacts(workspace_id,id) ON DELETE CASCADE,
  CONSTRAINT crm_deals_owner_fk
    FOREIGN KEY(workspace_id,owner_user_id)
    REFERENCES public.workspace_members(workspace_id,user_id) ON DELETE SET NULL (owner_user_id),
  CONSTRAINT crm_deals_creator_fk
    FOREIGN KEY(workspace_id,created_by)
    REFERENCES public.workspace_members(workspace_id,user_id) ON DELETE SET NULL (created_by)
);

CREATE INDEX IF NOT EXISTS idx_crm_deals_workspace_stage_updated
  ON public.crm_deals(workspace_id,stage,updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_crm_deals_workspace_contact
  ON public.crm_deals(workspace_id,contact_id,created_at DESC);
CREATE INDEX IF NOT EXISTS idx_crm_deals_workspace_owner
  ON public.crm_deals(workspace_id,owner_user_id,updated_at DESC)
  WHERE owner_user_id IS NOT NULL;

ALTER TABLE public.crm_deals ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.crm_deals FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS crm_deals_workspace_access ON public.crm_deals;
CREATE POLICY crm_deals_workspace_access ON public.crm_deals
  USING (
    workspace_id::text=current_setting('app.workspace_id',true)
    AND EXISTS (
      SELECT 1 FROM public.workspace_members m
       WHERE m.workspace_id=crm_deals.workspace_id
         AND m.user_id::text=current_setting('app.user_id',true)
         AND m.status='active'
    )
  )
  WITH CHECK (
    workspace_id::text=current_setting('app.workspace_id',true)
    AND EXISTS (
      SELECT 1 FROM public.workspace_members m
       WHERE m.workspace_id=crm_deals.workspace_id
         AND m.user_id::text=current_setting('app.user_id',true)
         AND m.status='active'
    )
  );

GRANT SELECT,INSERT,UPDATE ON public.crm_deals TO aiw_app;
REVOKE DELETE,TRUNCATE ON public.crm_deals FROM aiw_app;

COMMIT;
