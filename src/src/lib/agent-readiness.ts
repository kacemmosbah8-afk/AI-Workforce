import type { PoolClient } from "pg";

export type AgentReadiness = {
  ready: boolean;
  checks: Array<{ key: string; label: string; passed: boolean; required: boolean; detail: string }>;
  blockers: string[];
  recommendations: string[];
  checked_at: string;
};

const gatewayModelCache = new Map<string, { available: boolean; checkedAt: number }>();

async function isGatewayModelAvailable(modelName: string | null): Promise<boolean> {
  const rawBase = process.env.NEON_AI_GATEWAY_BASE_URL;
  const token = process.env.NEON_AI_GATEWAY_TOKEN;
  if (!rawBase || !token || !modelName) return false;
  const cached = gatewayModelCache.get(modelName);
  if (cached && Date.now() - cached.checkedAt < 30000) return cached.available;
  try {
    const url = new URL(rawBase);
    if (url.protocol !== "https:" || (url.pathname !== "" && url.pathname !== "/") || url.search || url.hash) return false;
    const response = await fetch(`${url.origin}/v1/models`, {
      headers: { Authorization: `Bearer ${token}` },
      cache: "no-store",
      signal: AbortSignal.timeout(6000),
    });
    if (!response.ok) return false;
    const catalog = await response.json() as { data?: Array<{ id?: string; enabled?: boolean }> };
    const available = (catalog.data || []).some((model) => model.id === modelName && model.enabled === true);
    gatewayModelCache.set(modelName, { available, checkedAt: Date.now() });
    return available;
  } catch {
    return false;
  }
}

export async function getAgentReadiness(
  client: PoolClient,
  workspaceId: string,
  agentId: string
): Promise<AgentReadiness | null> {
  const result = await client.query(
    `select a.id, a.name, a.description, a.current_version_id,
            v.instructions, v.model_name,
            (select count(*)::int from agent_knowledge k
              where k.workspace_id=a.workspace_id and k.agent_id=a.id and k.status='ready') as ready_knowledge,
            (select count(*)::int from agent_knowledge k
              where k.workspace_id=a.workspace_id and k.agent_id=a.id) as total_knowledge,
            (select count(*)::int from agent_tools t
              where t.workspace_id=a.workspace_id and t.agent_id=a.id and t.enabled=true) as enabled_tools,
            (select count(*)::int from (
              select distinct on (r.scenario_id) r.scenario_id,r.status
                from agent_test_results r
               where r.workspace_id=a.workspace_id and r.agent_id=a.id and r.version_id=a.current_version_id
                 and (r.scenario_id not like 'custom:%' or exists (select 1 from agent_test_cases tc where tc.workspace_id=a.workspace_id and tc.agent_id=a.id and tc.id=r.case_id and tc.enabled=true and r.created_at>=tc.updated_at))
               order by r.scenario_id,r.created_at desc
            ) latest) as quality_total,
            (select count(*)::int from (
              select distinct on (r.scenario_id) r.scenario_id,r.status
                from agent_test_results r
               where r.workspace_id=a.workspace_id and r.agent_id=a.id and r.version_id=a.current_version_id
                 and (r.scenario_id not like 'custom:%' or exists (select 1 from agent_test_cases tc where tc.workspace_id=a.workspace_id and tc.agent_id=a.id and tc.id=r.case_id and tc.enabled=true and r.created_at>=tc.updated_at))
               order by r.scenario_id,r.created_at desc
            ) latest where latest.status='passed') as quality_passed,
            (select count(*)::int from agent_test_cases tc
              where tc.workspace_id=a.workspace_id and tc.agent_id=a.id and tc.enabled=true and tc.severity='critical') as critical_cases,
            (select count(*)::int from (
              select distinct on (r.case_id) r.case_id,r.status,r.created_at as tested_at
                from agent_test_results r
               where r.workspace_id=a.workspace_id and r.agent_id=a.id and r.version_id=a.current_version_id and r.case_id is not null
               order by r.case_id,r.created_at desc
            ) latest where latest.status='passed' and exists (
              select 1 from agent_test_cases tc where tc.workspace_id=a.workspace_id and tc.agent_id=a.id
                and tc.id=latest.case_id and tc.enabled=true and latest.tested_at>=tc.updated_at and tc.severity='critical'
            )) as critical_cases_passed,
            (select count(*)::int from agent_channels ac
              join channel_accounts ca on ca.workspace_id=ac.workspace_id and ca.id=ac.channel_account_id
              where ac.workspace_id=a.workspace_id and ac.agent_id=a.id
                and ac.is_enabled=true and ca.status='connected') as connected_channels,
            (select count(*)::int from agent_channels ac
              join channel_accounts ca on ca.workspace_id=ac.workspace_id and ca.id=ac.channel_account_id
              join webchat_configs wc on wc.workspace_id=ca.workspace_id and wc.channel_account_id=ca.id and wc.agent_id=ac.agent_id
              where ac.workspace_id=a.workspace_id and ac.agent_id=a.id
                and ac.is_enabled=true and ca.channel='webchat' and ca.status='connected'
                and wc.public_key_hash ~ '^[a-f0-9]{64}
       from agents a
       left join agent_versions v
         on v.workspace_id=a.workspace_id and v.id=a.current_version_id
      where a.workspace_id=$1 and a.id=$2 and a.deleted_at is null
      limit 1`,
    [workspaceId, agentId]
  );
  const row = result.rows[0];
  if (!row) return null;

  const liveInferenceAvailable = await isGatewayModelAvailable(row.model_name);
  const hostedLiveChatReady = Number(row.hosted_live_chat_ready) > 0;
  const qualityReady = Number(row.quality_total) >= 5 && Number(row.quality_passed) === Number(row.quality_total) && Number(row.critical_cases_passed) === Number(row.critical_cases);
  const checks = [
    { key: "identity", label: "Employee profile", passed: typeof row.name === "string" && row.name.trim().length >= 2 && !!row.description?.trim(), required: true, detail: row.description?.trim() ? "Name and responsibility are defined." : "Add a short description of this employee's responsibility." },
    { key: "instructions", label: "Work instructions", passed: typeof row.instructions === "string" && row.instructions.trim().length >= 40, required: true, detail: row.instructions?.trim().length >= 40 ? "Operating instructions are ready." : "Add clear responsibilities, rules and escalation guidance." },
    { key: "version", label: "Saved configuration", passed: !!row.current_version_id, required: true, detail: row.current_version_id ? "A current configuration version is saved." : "Save the employee configuration first." },
    { key: "channel", label: "Customer channel", passed: Number(row.connected_channels) > 0, required: true, detail: Number(row.connected_channels) > 0 ? `${row.connected_channels} channel connection record(s) found; live provider health is checked separately.` : "Connect a customer channel. The platform will guide the connection without technical setup." },
    { key: "channel_health", label: "Live channel health", passed: hostedLiveChatReady, required: true, detail: hostedLiveChatReady ? "Hosted Live Chat is configured, origin-bound and verified by the platform; no customer provider credentials are required." : "External provider health is not verified yet. For a provider-free channel, configure hosted Live Chat first; WhatsApp and voice activation will unlock after their real provider checks are implemented." },
    { key: "quality_gate", label: "Employee quality gate", passed: qualityReady, required: true, detail: qualityReady ? `${row.quality_passed} latest scenario tests passed on this version, including all enabled critical custom tests.` : `Current version: ${row.quality_passed}/${row.quality_total} latest scenario tests passed; ${row.critical_cases_passed}/${row.critical_cases} critical custom tests passed. Complete at least five passing scenarios with no failed latest results and pass every critical custom test.` },
    { key: "inference", label: "AI runtime", passed: liveInferenceAvailable, required: true, detail: liveInferenceAvailable ? "The selected model is enabled on the live AI Gateway." : "Live AI inference is unavailable for the selected model. The platform administrator must connect the runtime or enable credits. No simulated test has been used." },
    { key: "knowledge", label: "Company knowledge", passed: Number(row.ready_knowledge) > 0, required: false, detail: Number(row.ready_knowledge) > 0 ? `${row.ready_knowledge} knowledge source(s) are ready.` : "No approved knowledge source is ready yet. Add company information to improve accuracy." },
    { key: "tools", label: "Work capabilities", passed: Number(row.enabled_tools) > 0, required: false, detail: Number(row.enabled_tools) > 0 ? `${row.enabled_tools} enabled capability/capabilities configured.` : "No extra tools are enabled. This is optional for basic conversations." },
  ];
  const blockers = checks.filter((item) => item.required && !item.passed).map((item) => item.detail);
  const recommendations = checks.filter((item) => !item.required && !item.passed).map((item) => item.detail);
  return { ready: blockers.length === 0, checks, blockers, recommendations, checked_at: new Date().toISOString() };
}
 and cardinality(wc.allowed_origins)>0) as hosted_live_chat_ready
       from agents a
       left join agent_versions v
         on v.workspace_id=a.workspace_id and v.id=a.current_version_id
      where a.workspace_id=$1 and a.id=$2 and a.deleted_at is null
      limit 1`,
    [workspaceId, agentId]
  );
  const row = result.rows[0];
  if (!row) return null;

  const liveInferenceAvailable = await isGatewayModelAvailable(row.model_name);
  const qualityReady = Number(row.quality_total) >= 5 && Number(row.quality_passed) === Number(row.quality_total) && Number(row.critical_cases_passed) === Number(row.critical_cases);
  const checks = [
    { key: "identity", label: "Employee profile", passed: typeof row.name === "string" && row.name.trim().length >= 2 && !!row.description?.trim(), required: true, detail: row.description?.trim() ? "Name and responsibility are defined." : "Add a short description of this employee's responsibility." },
    { key: "instructions", label: "Work instructions", passed: typeof row.instructions === "string" && row.instructions.trim().length >= 40, required: true, detail: row.instructions?.trim().length >= 40 ? "Operating instructions are ready." : "Add clear responsibilities, rules and escalation guidance." },
    { key: "version", label: "Saved configuration", passed: !!row.current_version_id, required: true, detail: row.current_version_id ? "A current configuration version is saved." : "Save the employee configuration first." },
    { key: "channel", label: "Customer channel", passed: Number(row.connected_channels) > 0, required: true, detail: Number(row.connected_channels) > 0 ? `${row.connected_channels} channel connection record(s) found; live provider health is checked separately.` : "Connect a customer channel. The platform will guide the connection without technical setup." },
    { key: "channel_health", label: "Live channel health", passed: false, required: true, detail: "A saved connection status does not prove that the provider can send and receive messages. Live provider verification is not implemented yet, so activation remains blocked until the platform completes a real health check." },
    { key: "quality_gate", label: "Employee quality gate", passed: qualityReady, required: true, detail: qualityReady ? `${row.quality_passed} latest scenario tests passed on this version, including all enabled critical custom tests.` : `Current version: ${row.quality_passed}/${row.quality_total} latest scenario tests passed; ${row.critical_cases_passed}/${row.critical_cases} critical custom tests passed. Complete at least five passing scenarios with no failed latest results and pass every critical custom test.` },
    { key: "inference", label: "AI runtime", passed: liveInferenceAvailable, required: true, detail: liveInferenceAvailable ? "The selected model is enabled on the live AI Gateway." : "Live AI inference is unavailable for the selected model. The platform administrator must connect the runtime or enable credits. No simulated test has been used." },
    { key: "knowledge", label: "Company knowledge", passed: Number(row.ready_knowledge) > 0, required: false, detail: Number(row.ready_knowledge) > 0 ? `${row.ready_knowledge} knowledge source(s) are ready.` : "No approved knowledge source is ready yet. Add company information to improve accuracy." },
    { key: "tools", label: "Work capabilities", passed: Number(row.enabled_tools) > 0, required: false, detail: Number(row.enabled_tools) > 0 ? `${row.enabled_tools} enabled capability/capabilities configured.` : "No extra tools are enabled. This is optional for basic conversations." },
  ];
  const blockers = checks.filter((item) => item.required && !item.passed).map((item) => item.detail);
  const recommendations = checks.filter((item) => !item.required && !item.passed).map((item) => item.detail);
  return { ready: blockers.length === 0, checks, blockers, recommendations, checked_at: new Date().toISOString() };
}
