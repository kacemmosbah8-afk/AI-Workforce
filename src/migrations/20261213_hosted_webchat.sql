-- Hosted Live Chat: tenant-owned widget configuration and opaque visitor sessions.
-- Public visitors never receive workspace IDs, provider credentials, or database access.
BEGIN;

CREATE TABLE IF NOT EXISTS public.webchat_configs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  channel_account_id uuid NOT NULL,
  agent_id uuid NOT NULL,
  public_key_hash text NOT NULL UNIQUE CHECK (length(public_key_hash)=64),
  public_key_prefix text NOT NULL CHECK (length(public_key_prefix) BETWEEN 8 AND 16),
  allowed_origins text[] NOT NULL DEFAULT '{}'::text[],
  display_name text NOT NULL DEFAULT 'Support',
  welcome_message text NOT NULL DEFAULT 'Hi! How can we help?',
  accent_color text NOT NULL DEFAULT '#315b4c'
    CHECK (accent_color ~ '^#[0-9A-Fa-f]{6}$'),
  launcher_position text NOT NULL DEFAULT 'right'
    CHECK (launcher_position IN ('left','right')),
  locale text NOT NULL DEFAULT 'en'
    CHECK (locale IN ('en','ar','fr','auto')),
  is_enabled boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT webchat_configs_workspace_id_id_key UNIQUE(workspace_id,id),
  CONSTRAINT webchat_configs_channel_account_fk
    FOREIGN KEY(workspace_id,channel_account_id)
    REFERENCES public.channel_accounts(workspace_id,id) ON DELETE CASCADE,
  CONSTRAINT webchat_configs_agent_fk
    FOREIGN KEY(workspace_id,agent_id)
    REFERENCES public.agents(workspace_id,id) ON DELETE RESTRICT,
  CONSTRAINT webchat_configs_workspace_key UNIQUE(workspace_id)
);

CREATE TABLE IF NOT EXISTS public.webchat_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  config_id uuid NOT NULL,
  conversation_id uuid NOT NULL,
  contact_id uuid NOT NULL,
  visitor_token_hash text NOT NULL UNIQUE CHECK (length(visitor_token_hash)=64),
  origin text NOT NULL,
  status text NOT NULL DEFAULT 'active'
    CHECK (status IN ('active','closed','expired','blocked')),
  message_count integer NOT NULL DEFAULT 0 CHECK (message_count BETWEEN 0 AND 10000),
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL DEFAULT (now()+interval '7 days'),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT webchat_sessions_workspace_id_id_key UNIQUE(workspace_id,id),
  CONSTRAINT webchat_sessions_config_fk
    FOREIGN KEY(workspace_id,config_id)
    REFERENCES public.webchat_configs(workspace_id,id) ON DELETE CASCADE,
  CONSTRAINT webchat_sessions_conversation_fk
    FOREIGN KEY(workspace_id,conversation_id)
    REFERENCES public.conversations(workspace_id,id) ON DELETE CASCADE,
  CONSTRAINT webchat_sessions_contact_fk
    FOREIGN KEY(workspace_id,contact_id)
    REFERENCES public.contacts(workspace_id,id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_webchat_sessions_expiry
  ON public.webchat_sessions(expires_at) WHERE status='active';
CREATE INDEX IF NOT EXISTS idx_webchat_sessions_conversation
  ON public.webchat_sessions(workspace_id,conversation_id,last_seen_at DESC);
CREATE INDEX IF NOT EXISTS idx_webchat_sessions_config
  ON public.webchat_sessions(config_id,created_at DESC);

ALTER TABLE public.webchat_configs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.webchat_configs FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS webchat_configs_workspace_access ON public.webchat_configs;
CREATE POLICY webchat_configs_workspace_access ON public.webchat_configs
  USING (
    workspace_id::text=current_setting('app.workspace_id',true)
    AND EXISTS (
      SELECT 1 FROM public.workspace_members m
      WHERE m.workspace_id=webchat_configs.workspace_id
        AND m.user_id::text=current_setting('app.user_id',true)
        AND m.status='active'
    )
  )
  WITH CHECK (
    workspace_id::text=current_setting('app.workspace_id',true)
    AND EXISTS (
      SELECT 1 FROM public.workspace_members m
      WHERE m.workspace_id=webchat_configs.workspace_id
        AND m.user_id::text=current_setting('app.user_id',true)
        AND m.status='active'
        AND m.role IN ('owner','admin','manager')
    )
  );

ALTER TABLE public.webchat_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.webchat_sessions FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS webchat_sessions_workspace_access ON public.webchat_sessions;
CREATE POLICY webchat_sessions_workspace_access ON public.webchat_sessions
  USING (
    workspace_id::text=current_setting('app.workspace_id',true)
    AND EXISTS (
      SELECT 1 FROM public.workspace_members m
      WHERE m.workspace_id=webchat_sessions.workspace_id
        AND m.user_id::text=current_setting('app.user_id',true)
        AND m.status='active'
    )
  )
  WITH CHECK (
    workspace_id::text=current_setting('app.workspace_id',true)
    AND EXISTS (
      SELECT 1 FROM public.workspace_members m
      WHERE m.workspace_id=webchat_sessions.workspace_id
        AND m.user_id::text=current_setting('app.user_id',true)
        AND m.status='active'
    )
  );

GRANT SELECT,INSERT,UPDATE ON public.webchat_configs TO aiw_app;
GRANT SELECT,INSERT,UPDATE ON public.webchat_sessions TO aiw_app;
REVOKE DELETE,TRUNCATE ON public.webchat_configs,public.webchat_sessions FROM aiw_app;

COMMIT;
