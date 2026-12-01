-- AI Workforce: durable employee QA, test suites and version regression
-- Apply only to a dedicated non-production Neon branch first.
BEGIN;

CREATE TABLE IF NOT EXISTS public.agent_test_cases (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  agent_id uuid NOT NULL,
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 2 AND 120),
  category text NOT NULL DEFAULT 'custom',
  customer_message text NOT NULL CHECK (length(btrim(customer_message)) BETWEEN 1 AND 8000),
  customer_message_ar text CHECK (customer_message_ar IS NULL OR length(customer_message_ar) <= 8000),
  knowledge_query text CHECK (knowledge_query IS NULL OR length(knowledge_query) <= 500),
  expected_behaviors jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(expected_behaviors) = 'array'),
  severity text NOT NULL DEFAULT 'medium' CHECK (severity IN ('critical','high','medium','low')),
  enabled boolean NOT NULL DEFAULT true,
  created_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT agent_test_cases_agent_fk FOREIGN KEY (workspace_id, agent_id)
    REFERENCES public.agents(workspace_id,id) ON DELETE CASCADE,
  CONSTRAINT agent_test_cases_workspace_id_id_key UNIQUE (workspace_id,id),
  CONSTRAINT agent_test_cases_workspace_agent_id_key UNIQUE (workspace_id,agent_id,id)
);

ALTER TABLE public.agent_test_cases ADD COLUMN IF NOT EXISTS knowledge_query text;

CREATE UNIQUE INDEX IF NOT EXISTS idx_agent_versions_workspace_agent_id ON public.agent_versions(workspace_id,agent_id,id);

CREATE INDEX IF NOT EXISTS idx_agent_test_cases_agent
  ON public.agent_test_cases(workspace_id,agent_id,enabled,severity);

CREATE TABLE IF NOT EXISTS public.agent_test_suites (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  agent_id uuid NOT NULL,
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 2 AND 120),
  description text,
  created_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT agent_test_suites_agent_fk FOREIGN KEY (workspace_id,agent_id)
    REFERENCES public.agents(workspace_id,id) ON DELETE CASCADE,
  CONSTRAINT agent_test_suites_workspace_id_id_key UNIQUE (workspace_id,id),
  CONSTRAINT agent_test_suites_workspace_agent_id_key UNIQUE (workspace_id,agent_id,id)
);

CREATE INDEX IF NOT EXISTS idx_agent_test_suites_agent
  ON public.agent_test_suites(workspace_id,agent_id,updated_at DESC);

CREATE TABLE IF NOT EXISTS public.agent_test_suite_cases (
  workspace_id uuid NOT NULL,
  agent_id uuid NOT NULL,
  suite_id uuid NOT NULL,
  case_id uuid NOT NULL,
  position integer NOT NULL DEFAULT 0 CHECK (position >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id,suite_id,case_id),
  FOREIGN KEY (workspace_id,agent_id,suite_id) REFERENCES public.agent_test_suites(workspace_id,agent_id,id) ON DELETE CASCADE,
  FOREIGN KEY (workspace_id,agent_id,case_id) REFERENCES public.agent_test_cases(workspace_id,agent_id,id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_agent_test_suite_cases_order
  ON public.agent_test_suite_cases(workspace_id,suite_id,position);

CREATE TABLE IF NOT EXISTS public.agent_test_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  agent_id uuid NOT NULL,
  run_type text NOT NULL DEFAULT 'single' CHECK (run_type IN ('single','suite','regression')),
  status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','running','passed','failed','blocked','partial','cancelled')),
  suite_id uuid,
  candidate_version_id uuid NOT NULL,
  baseline_version_id uuid,
  request_key text,
  total_count integer NOT NULL DEFAULT 0 CHECK (total_count >= 0),
  passed_count integer NOT NULL DEFAULT 0 CHECK (passed_count >= 0),
  failed_count integer NOT NULL DEFAULT 0 CHECK (failed_count >= 0),
  blocked_count integer NOT NULL DEFAULT 0 CHECK (blocked_count >= 0),
  average_score numeric(5,2) CHECK (average_score IS NULL OR (average_score >= 0 AND average_score <= 100)),
  summary jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(summary) = 'object'),
  metrics jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(metrics) = 'object'),
  created_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  started_at timestamptz,
  finished_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT agent_test_runs_agent_fk FOREIGN KEY (workspace_id,agent_id)
    REFERENCES public.agents(workspace_id,id) ON DELETE CASCADE,
  CONSTRAINT agent_test_runs_candidate_version_fk FOREIGN KEY (workspace_id,agent_id,candidate_version_id)
    REFERENCES public.agent_versions(workspace_id,agent_id,id),
  CONSTRAINT agent_test_runs_baseline_version_fk FOREIGN KEY (workspace_id,agent_id,baseline_version_id)
    REFERENCES public.agent_versions(workspace_id,agent_id,id),
  CONSTRAINT agent_test_runs_suite_fk FOREIGN KEY (workspace_id,agent_id,suite_id)
    REFERENCES public.agent_test_suites(workspace_id,agent_id,id),
  CONSTRAINT agent_test_runs_workspace_id_id_key UNIQUE (workspace_id,id)
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_agent_test_runs_idempotency
  ON public.agent_test_runs(workspace_id,agent_id,request_key) WHERE request_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_agent_test_runs_agent_history
  ON public.agent_test_runs(workspace_id,agent_id,created_at DESC);
CREATE INDEX IF NOT EXISTS idx_agent_test_runs_regression
  ON public.agent_test_runs(workspace_id,agent_id,candidate_version_id,baseline_version_id)
  WHERE run_type='regression';

CREATE TABLE IF NOT EXISTS public.agent_test_results (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL,
  run_id uuid NOT NULL,
  agent_id uuid NOT NULL,
  case_id uuid,
  scenario_id text NOT NULL,
  version_id uuid NOT NULL,
  status text NOT NULL CHECK (status IN ('passed','failed','blocked','error','unscored')),
  language text NOT NULL DEFAULT 'en' CHECK (language IN ('en','ar')),
  customer_message text NOT NULL,
  employee_reply text,
  evaluation jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(evaluation) = 'object'),
  score integer CHECK (score IS NULL OR score BETWEEN 0 AND 100),
  passed boolean,
  error_code text,
  metrics jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(metrics) = 'object'),
  retrieved_sources jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(retrieved_sources) = 'array'),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT agent_test_results_run_fk FOREIGN KEY (workspace_id,run_id)
    REFERENCES public.agent_test_runs(workspace_id,id) ON DELETE CASCADE,
  CONSTRAINT agent_test_results_agent_fk FOREIGN KEY (workspace_id,agent_id)
    REFERENCES public.agents(workspace_id,id) ON DELETE CASCADE,
  CONSTRAINT agent_test_results_case_fk FOREIGN KEY (workspace_id,agent_id,case_id)
    REFERENCES public.agent_test_cases(workspace_id,agent_id,id) ON DELETE SET NULL (case_id),
  CONSTRAINT agent_test_results_version_fk FOREIGN KEY (workspace_id,agent_id,version_id)
    REFERENCES public.agent_versions(workspace_id,agent_id,id)
);

CREATE INDEX IF NOT EXISTS idx_agent_test_results_run
  ON public.agent_test_results(workspace_id,run_id,created_at);
CREATE INDEX IF NOT EXISTS idx_agent_test_results_agent_quality
  ON public.agent_test_results(workspace_id,agent_id,version_id,status,created_at DESC);

ALTER TABLE public.agent_test_cases ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.agent_test_suites ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.agent_test_suite_cases ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.agent_test_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.agent_test_results ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS agent_test_cases_tenant_access ON public.agent_test_cases;
CREATE POLICY agent_test_cases_tenant_access ON public.agent_test_cases
  USING (workspace_id::text=current_setting('app.workspace_id',true)
    AND EXISTS (SELECT 1 FROM public.workspace_members m WHERE m.workspace_id=agent_test_cases.workspace_id
      AND m.user_id::text=current_setting('app.user_id',true) AND m.status='active'))
  WITH CHECK (workspace_id::text=current_setting('app.workspace_id',true)
    AND EXISTS (SELECT 1 FROM public.workspace_members m WHERE m.workspace_id=agent_test_cases.workspace_id
      AND m.user_id::text=current_setting('app.user_id',true) AND m.status='active'));

DROP POLICY IF EXISTS agent_test_suites_tenant_access ON public.agent_test_suites;
CREATE POLICY agent_test_suites_tenant_access ON public.agent_test_suites
  USING (workspace_id::text=current_setting('app.workspace_id',true)
    AND EXISTS (SELECT 1 FROM public.workspace_members m WHERE m.workspace_id=agent_test_suites.workspace_id
      AND m.user_id::text=current_setting('app.user_id',true) AND m.status='active'))
  WITH CHECK (workspace_id::text=current_setting('app.workspace_id',true)
    AND EXISTS (SELECT 1 FROM public.workspace_members m WHERE m.workspace_id=agent_test_suites.workspace_id
      AND m.user_id::text=current_setting('app.user_id',true) AND m.status='active'));

DROP POLICY IF EXISTS agent_test_suite_cases_tenant_access ON public.agent_test_suite_cases;
CREATE POLICY agent_test_suite_cases_tenant_access ON public.agent_test_suite_cases
  USING (workspace_id::text=current_setting('app.workspace_id',true)
    AND EXISTS (SELECT 1 FROM public.workspace_members m WHERE m.workspace_id=agent_test_suite_cases.workspace_id
      AND m.user_id::text=current_setting('app.user_id',true) AND m.status='active'))
  WITH CHECK (workspace_id::text=current_setting('app.workspace_id',true)
    AND EXISTS (SELECT 1 FROM public.workspace_members m WHERE m.workspace_id=agent_test_suite_cases.workspace_id
      AND m.user_id::text=current_setting('app.user_id',true) AND m.status='active'));

DROP POLICY IF EXISTS agent_test_runs_tenant_access ON public.agent_test_runs;
CREATE POLICY agent_test_runs_tenant_access ON public.agent_test_runs
  USING (workspace_id::text=current_setting('app.workspace_id',true)
    AND EXISTS (SELECT 1 FROM public.workspace_members m WHERE m.workspace_id=agent_test_runs.workspace_id
      AND m.user_id::text=current_setting('app.user_id',true) AND m.status='active'))
  WITH CHECK (workspace_id::text=current_setting('app.workspace_id',true)
    AND EXISTS (SELECT 1 FROM public.workspace_members m WHERE m.workspace_id=agent_test_runs.workspace_id
      AND m.user_id::text=current_setting('app.user_id',true) AND m.status='active'));

DROP POLICY IF EXISTS agent_test_results_tenant_access ON public.agent_test_results;
CREATE POLICY agent_test_results_tenant_access ON public.agent_test_results
  USING (workspace_id::text=current_setting('app.workspace_id',true)
    AND EXISTS (SELECT 1 FROM public.workspace_members m WHERE m.workspace_id=agent_test_results.workspace_id
      AND m.user_id::text=current_setting('app.user_id',true) AND m.status='active'))
  WITH CHECK (workspace_id::text=current_setting('app.workspace_id',true)
    AND EXISTS (SELECT 1 FROM public.workspace_members m WHERE m.workspace_id=agent_test_results.workspace_id
      AND m.user_id::text=current_setting('app.user_id',true) AND m.status='active'));


GRANT SELECT, INSERT, UPDATE, DELETE ON public.agent_test_cases TO aiw_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.agent_test_suites TO aiw_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.agent_test_suite_cases TO aiw_app;
GRANT SELECT, INSERT, UPDATE ON public.agent_test_runs TO aiw_app;
REVOKE DELETE, TRUNCATE ON public.agent_test_runs FROM aiw_app;
GRANT SELECT, INSERT ON public.agent_test_results TO aiw_app;
REVOKE UPDATE, DELETE, TRUNCATE ON public.agent_test_results FROM aiw_app;


CREATE TABLE IF NOT EXISTS public.agent_quality_alerts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  agent_id uuid NOT NULL,
  alert_type text NOT NULL CHECK (alert_type IN ('regression_detected','critical_test_failed','quality_drop')),
  severity text NOT NULL DEFAULT 'high' CHECK (severity IN ('critical','high','medium')),
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','acknowledged','resolved')),
  baseline_version_id uuid,
  candidate_version_id uuid,
  title text NOT NULL CHECK (length(btrim(title)) BETWEEN 3 AND 180),
  details jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(details)='object'),
  acknowledged_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  acknowledged_at timestamptz,
  resolved_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT agent_quality_alerts_agent_fk FOREIGN KEY (workspace_id,agent_id)
    REFERENCES public.agents(workspace_id,id) ON DELETE CASCADE,
  CONSTRAINT agent_quality_alerts_baseline_fk FOREIGN KEY (workspace_id,agent_id,baseline_version_id)
    REFERENCES public.agent_versions(workspace_id,agent_id,id),
  CONSTRAINT agent_quality_alerts_candidate_fk FOREIGN KEY (workspace_id,agent_id,candidate_version_id)
    REFERENCES public.agent_versions(workspace_id,agent_id,id),
  CONSTRAINT agent_quality_alerts_workspace_id_id_key UNIQUE (workspace_id,id)
);

CREATE INDEX IF NOT EXISTS idx_agent_quality_alerts_inbox
  ON public.agent_quality_alerts(workspace_id,status,created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS idx_agent_quality_alerts_active_regression
  ON public.agent_quality_alerts(workspace_id,agent_id,alert_type,baseline_version_id,candidate_version_id)
  WHERE status IN ('open','acknowledged') AND baseline_version_id IS NOT NULL AND candidate_version_id IS NOT NULL;

ALTER TABLE public.agent_quality_alerts ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS agent_quality_alerts_tenant_access ON public.agent_quality_alerts;
CREATE POLICY agent_quality_alerts_tenant_access ON public.agent_quality_alerts
  USING (workspace_id::text=current_setting('app.workspace_id',true)
    AND EXISTS (SELECT 1 FROM public.workspace_members m WHERE m.workspace_id=agent_quality_alerts.workspace_id
      AND m.user_id::text=current_setting('app.user_id',true) AND m.status='active'))
  WITH CHECK (workspace_id::text=current_setting('app.workspace_id',true)
    AND EXISTS (SELECT 1 FROM public.workspace_members m WHERE m.workspace_id=agent_quality_alerts.workspace_id
      AND m.user_id::text=current_setting('app.user_id',true) AND m.status='active'));

GRANT SELECT, INSERT, UPDATE ON public.agent_quality_alerts TO aiw_app;
REVOKE DELETE, TRUNCATE ON public.agent_quality_alerts FROM aiw_app;

COMMIT;
