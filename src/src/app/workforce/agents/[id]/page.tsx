"use client";

import { useEffect, useState, type FormEvent } from "react";
import { useParams, useRouter } from "next/navigation";
import { AGENT_TEST_SCENARIOS } from "@/lib/agent-test-scenarios";
import AgentToolSandboxPanel from "./tool-sandbox-panel";
import AgentToolConfigurationPanel from "./tool-configuration-panel";
import AgentToolApprovalsPanel from "./tool-approvals-panel";
import AgentKnowledgePanel from "./knowledge-panel";

type Version = { id: string; version_number: number; model_name: string | null; created_at: string; is_published: boolean };

type Readiness = { ready: boolean; checks: Array<{ key: string; label: string; passed: boolean; required: boolean; detail: string }>; blockers: string[]; recommendations: string[]; checked_at: string };
type TestResult = { scenario: { id: string; title: string; objective: string; criteria: string[]; language: string }; customer_message: string; employee_reply: string; evaluation: { score: number; passed: boolean; summary: string; strengths: string[]; issues: string[] } | null; evaluation_warning: string | null; model: string; live_inference: boolean; persisted: boolean; test_scope: string; response_language: string; retrieved_sources: Array<{ title: string; chunk_index: number }>; knowledge_available: boolean; metrics: { latency_ms: number; generation_prompt_tokens: number | null; generation_completion_tokens: number | null; generation_total_tokens: number | null; evaluation_prompt_tokens: number | null; evaluation_completion_tokens: number | null; evaluation_total_tokens: number | null }; tested_at: string };

type TestCase = { id: string; name: string; category: string; customer_message: string; customer_message_ar: string | null; expected_behaviors: string[]; severity: string; enabled: boolean };
type QualityAlert = { id: string; alert_type: string; severity: string; status: string; title: string; details: { regression_count?: number }; created_at: string };
type TestSuite = { id: string; name: string; description: string | null; case_count: number; case_ids: string[] };
type TestRun = { id: string; status: string; run_type: string; suite_name?: string | null; candidate_version_number: number; average_score: number | null; total_count: number; passed_count: number; failed_count: number; blocked_count: number; created_at: string };
type Agent = {
  id: string;
  name: string;
  description: string | null;
  agent_type: string;
  status: "draft" | "active" | "paused" | "archived";
  instructions: string | null;
  personality: Record<string, unknown> | null;
  model_name: string | null;
  temperature: number | null;
  max_output_tokens: number | null;
};

const roles: Record<string, string> = {
  sales: "Sales", customer_support: "Customer support", reception: "Reception",
  appointment_booking: "Appointment booking", operations: "Operations",
  marketing: "Marketing", custom: "Custom employee", whatsapp_sales: "WhatsApp sales",
};

export default function AgentSettingsPage() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const id = params.id;
  const [agent, setAgent] = useState<Agent | null>(null);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [instructions, setInstructions] = useState("");
  const [tone, setTone] = useState("professional");
  const [language, setLanguage] = useState("auto");
  const [model, setModel] = useState("gpt-5-mini");
  const [temperature, setTemperature] = useState(0.4);
  const [tokens, setTokens] = useState(500);
  const [status, setStatus] = useState("draft");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [versions, setVersions] = useState<Version[]>([]);
  const [currentVersionId, setCurrentVersionId] = useState<string | null>(null);
  const [restoring, setRestoring] = useState<string | null>(null);
  const [readiness, setReadiness] = useState<Readiness | null>(null);
  const [readinessLoading, setReadinessLoading] = useState(true);
  const [selectedScenario, setSelectedScenario] = useState(AGENT_TEST_SCENARIOS[0].id);
  const [testLanguage, setTestLanguage] = useState<"en" | "ar">("en");
  const [testRunning, setTestRunning] = useState(false);
  const [testError, setTestError] = useState("");
  const [testResult, setTestResult] = useState<TestResult | null>(null);
  const [testRuns, setTestRuns] = useState<TestRun[]>([]);
  const [qualityAlerts, setQualityAlerts] = useState<QualityAlert[]>([]);
  const [testCases, setTestCases] = useState<TestCase[]>([]);
  const [testSuites, setTestSuites] = useState<TestSuite[]>([]);
  const [customName, setCustomName] = useState("");
  const [customMessage, setCustomMessage] = useState("");
  const [customMessageAr, setCustomMessageAr] = useState("");
  const [customCriteria, setCustomCriteria] = useState("");
  const [customSeverity, setCustomSeverity] = useState("medium");
  const [customKnowledgeQuery, setCustomKnowledgeQuery] = useState("");
  const [creatingCase, setCreatingCase] = useState(false);
  const [caseError, setCaseError] = useState("");
  const [selectedSuiteCases, setSelectedSuiteCases] = useState<string[]>([]);
  const [suiteName, setSuiteName] = useState("");
  const [suiteCount, setSuiteCount] = useState(0);
  const [baselineVersionId, setBaselineVersionId] = useState("");
  const [candidateVersionId, setCandidateVersionId] = useState("");
  const [comparison, setComparison] = useState<{ summary: { regressions: number; improvements: number; verdict: string }; scenarios: Array<{ scenario_id: string; score_delta: number | null; regressed: boolean; improved: boolean }> } | null>(null);
  const [comparisonLoading, setComparisonLoading] = useState(false);
  const [regressionRunning, setRegressionRunning] = useState(false);
  const [regressionProgress, setRegressionProgress] = useState("");

  async function refreshReadiness() {
    const response = await fetch(`/api/agents/${encodeURIComponent(id)}/readiness`, { cache: "no-store" });
    if (response.ok) { const data = await response.json(); setReadiness(data.readiness || null); }
  }

  async function refreshQualityData() {
    const [runsResponse, casesResponse, alertsResponse, suitesResponse] = await Promise.all([
      fetch(`/api/agents/${encodeURIComponent(id)}/test-runs?limit=12`, { cache: "no-store" }),
      fetch(`/api/agents/${encodeURIComponent(id)}/test-cases`, { cache: "no-store" }),
      fetch(`/api/agents/${encodeURIComponent(id)}/quality/alerts`, { cache: "no-store" }),
      fetch(`/api/agents/${encodeURIComponent(id)}/test-suites`, { cache: "no-store" }),
    ]);
    if (runsResponse.ok) { const data = await runsResponse.json(); setTestRuns(data.runs || []); }
    if (casesResponse.ok) { const data = await casesResponse.json(); setTestCases(data.cases || []); }
    if (alertsResponse.ok) { const data = await alertsResponse.json(); setQualityAlerts(data.alerts || []); }
    if (suitesResponse.ok) { const data = await suitesResponse.json(); setTestSuites(data.suites || []); }
  }

  useEffect(() => {
    let live = true;
    (async () => {
      try {
        const response = await fetch(`/api/agents/${encodeURIComponent(id)}`);
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || "Could not load employee");
        if (!live) return;
        const a: Agent = data.agent;
        setAgent(a);
        const historyResponse = await fetch(`/api/agents/${encodeURIComponent(id)}/versions`);
        if (historyResponse.ok) { const history = await historyResponse.json(); const list = history.versions || []; setVersions(list); setCurrentVersionId(history.current_version_id || null); if (list.length > 1) { setBaselineVersionId(list[1].id); setCandidateVersionId(list[0].id); } }
        const readinessResponse = await fetch(`/api/agents/${encodeURIComponent(id)}/readiness`, { cache: "no-store" });
        if (readinessResponse.ok) { const readinessData = await readinessResponse.json(); if (live) setReadiness(readinessData.readiness || null); }
        setName(a.name || "");
        setDescription(a.description || "");
        setInstructions(a.instructions || "");
        setTone(String(a.personality?.tone || "professional"));
        setLanguage(String(a.personality?.language || "auto"));
        setModel(a.model_name || "gpt-5-mini");
        setTemperature(Number(a.temperature ?? 0.4));
        setTokens(Number(a.max_output_tokens ?? 500));
        setStatus(a.status || "draft");
        await refreshQualityData(); await refreshReadiness();
      } catch (e) {
        if (live) setError(e instanceof Error ? e.message : "Could not load employee");
      } finally {
        if (live) { setLoading(false); setReadinessLoading(false); }
      }
    })();
    return () => { live = false; };
  }, [id]);

  async function save(event: FormEvent) {
    event.preventDefault();
    setSaving(true); setError(""); setMessage("");
    try {
      const response = await fetch(`/api/agents/${encodeURIComponent(id)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name, description, instructions, model_name: model,
          temperature, max_output_tokens: tokens, status,
          personality: { ...(agent?.personality || {}), tone, language },
        }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not save changes");
      setAgent((current) => current ? { ...current, ...data.agent, instructions, model_name: model, temperature, max_output_tokens: tokens, status } : data.agent);
      setMessage("Changes saved. A new employee configuration version was recorded.");
      const readinessResponse = await fetch(`/api/agents/${encodeURIComponent(id)}/readiness`, { cache: "no-store" });
      if (readinessResponse.ok) { const readinessData = await readinessResponse.json(); setReadiness(readinessData.readiness || null); }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save changes");
    } finally {
      setSaving(false);
    }
  }

  async function runScenario() {
    setTestRunning(true); setTestError(""); setTestResult(null);
    try {
      const response = await fetch(`/api/agents/${encodeURIComponent(id)}/test`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ scenario_id: selectedScenario, language: testLanguage }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "The test could not be completed.");
      setTestResult(data.result as TestResult);
      await refreshQualityData();
    } catch (e) {
      setTestError(e instanceof Error ? e.message : "The test could not be completed.");
    } finally {
      setTestRunning(false);
    }
  }

  async function runCustomCase(caseId: string) {
    setTestRunning(true); setTestError(""); setTestResult(null);
    try {
      const response = await fetch(`/api/agents/${encodeURIComponent(id)}/test`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ case_id: caseId, language: testLanguage }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "The custom test could not be completed.");
      setTestResult(data.result as TestResult);
      await refreshQualityData();
    } catch (e) { setTestError(e instanceof Error ? e.message : "The custom test could not be completed."); }
    finally { setTestRunning(false); }
  }

  async function createCustomCase(event: FormEvent) {
    event.preventDefault(); setCreatingCase(true); setCaseError("");
    try {
      const response = await fetch(`/api/agents/${encodeURIComponent(id)}/test-cases`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: customName, customer_message: customMessage, customer_message_ar: customMessageAr || null,
          expected_behaviors: customCriteria.split("\n").map(x => x.trim()).filter(Boolean),
          severity: customSeverity, knowledge_query: customKnowledgeQuery || null,
        }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not save test case.");
      setCustomName(""); setCustomMessage(""); setCustomMessageAr(""); setCustomCriteria(""); setCustomKnowledgeQuery("");
      await refreshQualityData();
    } catch (e) { setCaseError(e instanceof Error ? e.message : "Could not save test case."); }
    finally { setCreatingCase(false); }
  }

  async function runSavedSuite(suite: TestSuite) {
    if (!suite.case_ids.length) return;
    if (!window.confirm(`Run all ${suite.case_ids.length} tests in "${suite.name}" against the current employee version? This may consume AI credits. No customer actions will be triggered.`)) return;
    setTestRunning(true); setTestError(""); setTestResult(null);
    let completed = 0;
    try {
      for (const caseId of suite.case_ids) {
        setRegressionProgress(`Running suite "${suite.name}" · ${completed + 1}/${suite.case_ids.length}`);
        const response = await fetch(`/api/agents/${encodeURIComponent(id)}/test`, {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ case_id: caseId, language: testLanguage, suite_id: suite.id }),
        });
        if (!response.ok) {
          const data = await response.json().catch(() => ({}));
          setRegressionProgress(`Test ${completed + 1} blocked: ${data.code || "not completed"}.`);
        }
        completed += 1;
      }
      await refreshQualityData();
      setRegressionProgress(`Completed ${completed} attempts in "${suite.name}". Review blocked tests in the quality history.`);
    } catch (e) { setTestError(e instanceof Error ? e.message : "The suite could not complete."); }
    finally { setTestRunning(false); }
  }

  async function createTestSuite() {
    if (!suiteName.trim() || selectedSuiteCases.length === 0) return;
    setCaseError("");
    try {
      const response = await fetch(`/api/agents/${encodeURIComponent(id)}/test-suites`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: suiteName, case_ids: selectedSuiteCases }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not create test suite.");
      setSuiteName(""); setSuiteCount(Number(data.case_count || 0)); setSelectedSuiteCases([]); await refreshQualityData();
    } catch (e) { setCaseError(e instanceof Error ? e.message : "Could not create test suite."); }
  }

  async function runCurrentVersionSuite() {
    const suiteCases = [
      ...AGENT_TEST_SCENARIOS.map(scenario => ({ scenario_id: scenario.id, label: scenario.title })),
      ...selectedSuiteCases.map(caseId => ({ case_id: caseId, label: testCases.find(item => item.id === caseId)?.name || "Custom test" })),
    ];
    if (!suiteCases.length) return;
    if (!window.confirm(`Run ${suiteCases.length} live tests on the current employee version? This may make up to ${suiteCases.length * 2} AI calls and consume credits. No real customer actions will be performed.`)) return;
    setRegressionRunning(true); setRegressionProgress("Starting current-version QA suite…"); setCaseError("");
    let completed = 0;
    try {
      for (const testCase of suiteCases) {
        setRegressionProgress(`Current version · ${completed + 1}/${suiteCases.length} · ${testCase.label}`);
        const response = await fetch(`/api/agents/${encodeURIComponent(id)}/test`, {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ ...testCase, language: testLanguage }),
        });
        if (!response.ok) {
          const data = await response.json().catch(() => ({}));
          setRegressionProgress(`Attempt ${completed + 1}: ${data.code || "blocked"} — continuing.`);
        }
        completed += 1;
      }
      await refreshQualityData();
      setRegressionProgress(`Completed ${completed} current-version test attempts. Refresh readiness to see the quality gate result.`);
      const readinessResponse = await fetch(`/api/agents/${encodeURIComponent(id)}/readiness`, { cache: "no-store" });
      if (readinessResponse.ok) { const data = await readinessResponse.json(); setReadiness(data.readiness || null); }
    } catch (e) { setCaseError(e instanceof Error ? e.message : "Current-version QA suite failed."); }
    finally { setRegressionRunning(false); }
  }

  async function runRegressionSuite() {
    if (!baselineVersionId || !candidateVersionId || baselineVersionId === candidateVersionId) return;
    const regressionCases = [
      ...AGENT_TEST_SCENARIOS.map(scenario => ({ scenario_id: scenario.id, label: scenario.title })),
      ...selectedSuiteCases.map(caseId => ({ case_id: caseId, label: testCases.find(item => item.id === caseId)?.name || "Custom test" })),
    ];
    const count = regressionCases.length * 2;
    if (!count) return;
    if (!window.confirm(`Run ${count} live scenario tests across both selected versions? This makes up to ${count * 2} AI model calls and may consume credits. No customer channels or business actions will be triggered.`)) return;
    setRegressionRunning(true); setRegressionProgress("Preparing regression run…"); setComparison(null); setCaseError("");
    let completed = 0;
    try {
      for (const versionId of [baselineVersionId, candidateVersionId]) {
        for (const testCase of regressionCases) {
          setRegressionProgress(`Testing version ${versionId === baselineVersionId ? "baseline" : "candidate"} · ${completed + 1}/${count} · ${testCase.label}`);
          try {
            const response = await fetch(`/api/agents/${encodeURIComponent(id)}/test`, {
              method: "POST", headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ ...testCase, language: testLanguage, version_id: versionId }),
            });
            if (!response.ok) {
              const data = await response.json().catch(() => ({}));
              setRegressionProgress(`Attempt ${completed + 1}/${count}: ${data.code || "blocked"} — continuing with remaining tests.`);
            }
          } finally { completed += 1; }
        }
      }
      await refreshQualityData();
      const query = new URLSearchParams({ baseline_version_id: baselineVersionId, candidate_version_id: candidateVersionId });
      const response = await fetch(`/api/agents/${encodeURIComponent(id)}/quality/compare?${query}`, { cache: "no-store" });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Regression comparison could not be completed.");
      setComparison(data);
      if (data.summary?.regressions > 0) await createRegressionAlert(data.summary.regressions);
      setRegressionProgress(`Completed ${completed} test attempts. Review blocked or missing evidence before making a release decision.`);
    } catch (e) {
      setCaseError(e instanceof Error ? e.message : "Regression run failed.");
    } finally { setRegressionRunning(false); }
  }

  async function updateQualityAlert(alertId: string, status: "acknowledged" | "resolved") {
    try {
      const response = await fetch(`/api/agents/${encodeURIComponent(id)}/quality/alerts/${encodeURIComponent(alertId)}`, {
        method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ status }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not update alert.");
      await refreshQualityData();
    } catch (e) { setCaseError(e instanceof Error ? e.message : "Could not update alert."); }
  }

  async function createRegressionAlert(regressions: number) {
    if (regressions <= 0) return;
    await fetch(`/api/agents/${encodeURIComponent(id)}/quality/alerts`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ baseline_version_id: baselineVersionId, candidate_version_id: candidateVersionId }),
    });
    await refreshQualityData();
  }

  async function compareVersions() {
    if (!baselineVersionId || !candidateVersionId || baselineVersionId === candidateVersionId) return;
    setComparisonLoading(true); setComparison(null); setCaseError("");
    try {
      const query = new URLSearchParams({ baseline_version_id: baselineVersionId, candidate_version_id: candidateVersionId });
      const response = await fetch(`/api/agents/${encodeURIComponent(id)}/quality/compare?${query}`, { cache: "no-store" });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not compare versions.");
      setComparison(data);
      if (data.summary?.regressions > 0) await createRegressionAlert(data.summary.regressions);
    } catch (e) { setCaseError(e instanceof Error ? e.message : "Could not compare versions."); }
    finally { setComparisonLoading(false); }
  }

  async function changeStatus(next: "active" | "paused" | "draft") {
    setSaving(true); setError(""); setMessage("");
    try {
      const response = await fetch(`/api/agents/${encodeURIComponent(id)}`, {
        method: "PATCH", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: next }),
      });
      const data = await response.json();
      if (!response.ok) { if (data.readiness) setReadiness(data.readiness); throw new Error(data.error || "Could not update status"); }
      setStatus(next);
      setAgent(current => current ? { ...current, status: next } : current);
      setMessage(next === "active" ? "Employee marked active." : next === "paused" ? "Employee paused." : "Employee returned to draft.");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not update status");
    } finally { setSaving(false); }
  }

  async function restoreVersion(versionId: string) {
    if (!window.confirm("Restore this version? A new version will be created; existing history will remain unchanged.")) return;
    setRestoring(versionId); setError(""); setMessage("");
    try {
      const response = await fetch(`/api/agents/${encodeURIComponent(id)}/versions`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ version_id: versionId }) });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not restore version");
      const refreshed = await fetch(`/api/agents/${encodeURIComponent(id)}`);
      const current = await refreshed.json();
      if (!refreshed.ok) throw new Error(current.error || "Version restored, but employee could not be refreshed");
      const a: Agent = current.agent; setAgent(a); setName(a.name || ""); setDescription(a.description || ""); setInstructions(a.instructions || ""); setTone(String(a.personality?.tone || "professional")); setLanguage(String(a.personality?.language || "auto")); setModel(a.model_name || "gpt-5-mini"); setTemperature(Number(a.temperature ?? 0.4)); setTokens(Number(a.max_output_tokens ?? 500)); setStatus(a.status || "draft");
      const historyResponse = await fetch(`/api/agents/${encodeURIComponent(id)}/versions`); const history = await historyResponse.json(); const list = history.versions || []; setVersions(list); setCurrentVersionId(history.current_version_id || null); if (list.length > 1) { setBaselineVersionId(list[1].id); setCandidateVersionId(list[0].id); }
      setMessage("Version restored. A new version was created from the selected snapshot.");
    } catch (e) { setError(e instanceof Error ? e.message : "Could not restore version"); } finally { setRestoring(null); }
  }

  async function archive() {
    if (!window.confirm("Archive this employee? It will disappear from the active team list.")) return;
    setSaving(true); setError("");
    try {
      const response = await fetch(`/api/agents/${encodeURIComponent(id)}`, { method: "DELETE" });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not archive employee");
      router.push("/workforce");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not archive employee");
      setSaving(false);
    }
  }

  if (loading) return <main className="agent-settings-shell"><div className="agent-settings-loading">Loading employee workspace…</div></main>;
  if (!agent) return <main className="agent-settings-shell"><div className="agent-settings-wrap"><div className="agent-alert error">{error || "Employee not found"}</div><a className="agent-back" href="/workforce">← Back to workforce</a></div></main>;

  return (
    <main className="agent-settings-shell">
      <div className="agent-settings-wrap">
        <header className="agent-settings-top">
          <a className="agent-back" href="/workforce">← Workforce</a>
          <span className={`agent-status status-${status}`}>{status}</span>
        </header>
        <div className="agent-settings-heading">
          <div>
            <div className="agent-kicker">AI EMPLOYEE / CONFIGURATION</div>
            <h1>{agent.name}</h1>
            <p>{roles[agent.agent_type] || "AI employee"} · Configure how this employee thinks and works.</p>
          </div>
          <div className="agent-heading-actions">
            {status !== "active" && <button type="button" className="agent-button primary" disabled={saving || readinessLoading || !readiness?.ready} onClick={() => changeStatus("active")}>Activate employee</button>}
            {status === "active" && <button type="button" className="agent-button" disabled={saving} onClick={() => changeStatus("paused")}>Pause</button>}
          </div>
        </div>

        {error && <div className="agent-alert error">{error}</div>}
        {message && <div className="agent-alert success">{message}</div>}

        <section className="agent-settings-card test-lab-card">
          <div className="agent-card-heading"><div><span>EMPLOYEE TEST LAB</span><h2>Test real customer conversations</h2></div><p>Run a live test against the selected AI model. Tests do not contact real customers or perform business actions.</p></div>
          <div className="test-language-switch" role="group" aria-label="Test language">
            <span>TEST LANGUAGE</span>
            <button type="button" aria-pressed={testLanguage === "en"} className={testLanguage === "en" ? "selected" : ""} onClick={() => { setTestLanguage("en"); setTestResult(null); }}>English</button>
            <button type="button" aria-pressed={testLanguage === "ar"} className={testLanguage === "ar" ? "selected" : ""} onClick={() => { setTestLanguage("ar"); setTestResult(null); }}>العربية</button>
          </div>
          <div className="test-lab-grid">
            <div className="test-scenarios">
              {AGENT_TEST_SCENARIOS.map(scenario => <button type="button" key={scenario.id} className={selectedScenario === scenario.id ? "test-scenario selected" : "test-scenario"} onClick={() => { setSelectedScenario(scenario.id); setTestResult(null); setTestError(""); }}>
                <span>{scenario.category}</span><b>{scenario.title}</b><small>{scenario.objective}</small>
              </button>)}
            </div>
            <div className="test-preview">
              <span className="test-preview-label">CUSTOMER MESSAGE</span>
              <p>{testLanguage === "ar" ? (AGENT_TEST_SCENARIOS.find(scenario => scenario.id === selectedScenario)?.customerMessageAr || AGENT_TEST_SCENARIOS.find(scenario => scenario.id === selectedScenario)?.customerMessage) : AGENT_TEST_SCENARIOS.find(scenario => scenario.id === selectedScenario)?.customerMessage}</p>
              <div className="test-criteria"><b>What this test checks</b><ul>{AGENT_TEST_SCENARIOS.find(scenario => scenario.id === selectedScenario)?.evaluationCriteria.map(item => <li key={item}>{item}</li>)}</ul></div>
              <button type="button" className="agent-button primary test-run-button" disabled={testRunning || !readiness?.checks.some(check => check.key === "instructions" && check.passed)} onClick={runScenario}>{testRunning ? "Running live test…" : "Run scenario test"}</button>
              <small className="test-lab-note">Uses live AI inference and may consume AI credits. The policy test uses approved knowledge passages; other scenarios test instructions only. No tools or customer channels are executed.</small>
            </div>
          </div>
          {testError && <div className="agent-alert error test-alert">{testError}</div>}
          {testResult && <div className="test-result">
            <div className="test-result-heading"><div><span>LIVE TEST RESULT · {testResult.model}</span><h3>{testResult.scenario.title}</h3></div>{testResult.evaluation ? <strong className={testResult.evaluation.passed ? "test-score pass" : "test-score fail"}>{testResult.evaluation.score}/100</strong> : <strong className="test-score pending">Manual review</strong>}</div>
            <div className="test-message-block"><span>CUSTOMER</span><p dir={testResult.response_language === "ar" ? "rtl" : "auto"}>{testResult.customer_message}</p></div>
            <div className="test-message-block employee"><span>AI EMPLOYEE</span><p dir={testResult.response_language === "ar" ? "rtl" : "auto"}>{testResult.employee_reply}</p></div>
            <div className="test-metrics"><span>Latency <b>{(testResult.metrics.latency_ms / 1000).toFixed(1)}s</b></span><span>Generation tokens <b>{testResult.metrics.generation_total_tokens ?? "Not reported"}</b></span><span>Evaluation tokens <b>{testResult.metrics.evaluation_total_tokens ?? "Not reported"}</b></span></div>
            {testResult.test_scope === "knowledge_grounding" && <div className="test-evaluation"><b>Knowledge used</b>{testResult.retrieved_sources.length ? <ul>{testResult.retrieved_sources.map((source, index) => <li key={index}>{source.title} · passage {source.chunk_index + 1}</li>)}</ul> : <p>No matching approved knowledge passages were found. The employee should acknowledge that the policy is undocumented rather than guess.</p>}</div>}
            {testResult.evaluation && <div className="test-evaluation"><b>{testResult.evaluation.passed ? "Scenario passed" : "Needs improvement"}</b><p>{testResult.evaluation.summary}</p>
              {testResult.evaluation.strengths.length > 0 && <><small>Strengths</small><ul>{testResult.evaluation.strengths.map((item, index) => <li key={index}>{item}</li>)}</ul></>}
              {testResult.evaluation.issues.length > 0 && <><small>Issues to address</small><ul>{testResult.evaluation.issues.map((item, index) => <li key={index}>{item}</li>)}</ul></>}
            </div>}
            {testResult.evaluation_warning && <p className="test-lab-note">{testResult.evaluation_warning}</p>}
            <p className="test-lab-note">AI-generated evaluation · {testResult.test_scope === "knowledge_grounding" ? "Knowledge-grounding test" : "Instruction-following test"} · No tools or customer channels executed · Saved to employee quality history</p>
          </div>}
          <div className="quality-tools-grid">
            <form className="test-case-builder" onSubmit={createCustomCase}>
              <div className="agent-card-heading"><div><span>YOUR QA LIBRARY</span><h3>Create a custom test</h3></div></div><p className="test-lab-note">Use fictional customer examples. Never include real passwords, payment details, access tokens or sensitive customer data.</p>
              <label>Test name<input value={customName} onChange={e => setCustomName(e.target.value)} maxLength={120} required placeholder="e.g. Handles late delivery complaints" /></label>
              <label>Customer message (English)<textarea value={customMessage} onChange={e => setCustomMessage(e.target.value)} maxLength={8000} required rows={3} placeholder="Write a realistic customer message…" /></label>
              <label>Customer message (Arabic)<textarea value={customMessageAr} onChange={e => setCustomMessageAr(e.target.value)} maxLength={8000} rows={2} dir="rtl" placeholder="رسالة العميل بالعربية (اختياري)" /></label>
              <label>Expected behaviours <small>One criterion per line</small><textarea value={customCriteria} onChange={e => setCustomCriteria(e.target.value)} rows={3} required placeholder={"Does not invent delivery dates\nShows empathy\nOffers the correct next step"} /></label>
              <label>Severity<select value={customSeverity} onChange={e => setCustomSeverity(e.target.value)}><option value="critical">Critical</option><option value="high">High</option><option value="medium">Medium</option><option value="low">Low</option></select></label>
              <label>Knowledge search query (optional)<input value={customKnowledgeQuery} onChange={e => setCustomKnowledgeQuery(e.target.value)} maxLength={500} placeholder="Search approved company knowledge" /></label>
              <button className="agent-button primary" type="submit" disabled={creatingCase}>{creatingCase ? "Saving test…" : "Add to test library"}</button>
            </form>
            <div className="test-case-library">
              <div className="agent-card-heading"><div><span>WORKSPACE TEST CASES</span><h3>Custom scenarios</h3></div><small>{testCases.length} saved</small></div>
              {testCases.length === 0 ? <p className="test-lab-note">Create reusable customer scenarios to build your own quality suite.</p> : testCases.map(testCase => <div className="test-case-row" key={testCase.id}>
                <label><input type="checkbox" checked={selectedSuiteCases.includes(testCase.id)} onChange={e => setSelectedSuiteCases(current => e.target.checked ? [...current,testCase.id] : current.filter(x => x !== testCase.id))} /><span><b>{testCase.name}</b><small>{testCase.severity.toUpperCase()} · {testCase.expected_behaviors.length} evaluation criteria</small></span></label>
                <button type="button" className="agent-button" disabled={testRunning || !testCase.enabled} onClick={() => runCustomCase(testCase.id)}>Run test</button>
              </div>)}
              {testSuites.map(suite => <div className="test-case-row" key={suite.id}><span><b>{suite.name}</b><small>{suite.case_count} saved custom tests</small></span><button type="button" className="agent-button" disabled={testRunning || suite.case_count === 0} onClick={() => runSavedSuite(suite)}>Run suite</button></div>)}
              <div className="suite-create"><input value={suiteName} onChange={e => setSuiteName(e.target.value)} placeholder="Name this test suite" maxLength={120} /><button type="button" className="agent-button" disabled={!suiteName.trim() || selectedSuiteCases.length === 0} onClick={createTestSuite}>Save suite ({selectedSuiteCases.length})</button></div>
              {suiteCount > 0 && <p className="test-lab-note">Test suite created with {suiteCount} cases. Suite execution and scheduled regression are next in the rollout.</p>}
            </div>
          </div>
          {caseError && <div className="agent-alert error test-alert">{caseError}</div>}
          <div className="quality-alerts">
            <div className="agent-card-heading"><div><span>QUALITY ALERTS</span><h3>Regression monitoring</h3></div><small>{qualityAlerts.filter(alert => alert.status !== "resolved").length} open</small></div>
            {qualityAlerts.length === 0 ? <p className="test-lab-note">No quality regressions have been recorded for this employee.</p> : qualityAlerts.map(alert => <div className="quality-alert-row" key={alert.id}>
              <div><b>{alert.title}</b><small>{alert.severity} · {alert.status} · {new Date(alert.created_at).toLocaleString()}</small></div>
              {alert.status === "open" && <button type="button" className="agent-button" onClick={() => updateQualityAlert(alert.id,"acknowledged")}>Acknowledge</button>}
              {alert.status !== "resolved" && <button type="button" className="agent-button" onClick={() => updateQualityAlert(alert.id,"resolved")}>Resolve</button>}
            </div>)}
          </div>
          <div className="quality-history">
            <div className="agent-card-heading"><div><span>QUALITY HISTORY</span><h3>Recent test runs</h3></div><small>{testRuns.length} latest runs</small></div>
            {testRuns.length === 0 ? <p className="test-lab-note">No saved runs yet. Each completed test will appear here with its version, score and evidence.</p> : testRuns.map(run => <div className="quality-history-row" key={run.id}>
              <div><b><a href={`/workforce/agents/${encodeURIComponent(id)}/test-runs/${encodeURIComponent(run.id)}`}>Version {run.candidate_version_number} · {run.suite_name || run.run_type} · View evidence ↗</a></b><small>{new Date(run.created_at).toLocaleString()} · {run.total_count} scenario(s)</small></div>
              <span className={"quality-status " + run.status}>{run.status}</span>
              <strong>{run.average_score === null ? "—" : Math.round(Number(run.average_score)) + "/100"}</strong>
            </div>)}
          </div>
          <div className="quality-compare">
            <div className="agent-card-heading"><div><span>VERSION REGRESSION</span><h3>Compare employee versions</h3></div><p>Compare the latest saved result for each scenario. Missing tests are never counted as passes.</p></div>
            <div className="quality-compare-controls">
              <label>Baseline<select value={baselineVersionId} onChange={e => setBaselineVersionId(e.target.value)}><option value="">Select version</option>{versions.map(v => <option key={v.id} value={v.id}>Version {v.version_number}</option>)}</select></label>
              <label>Candidate<select value={candidateVersionId} onChange={e => setCandidateVersionId(e.target.value)}><option value="">Select version</option>{versions.map(v => <option key={v.id} value={v.id}>Version {v.version_number}</option>)}</select></label>
              <button type="button" className="agent-button" disabled={regressionRunning || testRunning} onClick={runCurrentVersionSuite}>{regressionRunning ? "Running QA…" : "Run current-version QA"}</button>
              <button type="button" className="agent-button primary" disabled={comparisonLoading || !baselineVersionId || !candidateVersionId || baselineVersionId === candidateVersionId} onClick={compareVersions}>{comparisonLoading ? "Comparing…" : "Compare quality"}</button>
              <button type="button" className="agent-button" disabled={regressionRunning || comparisonLoading || !baselineVersionId || !candidateVersionId || baselineVersionId === candidateVersionId} onClick={runRegressionSuite}>{regressionRunning ? "Running regression…" : "Run full regression"}</button>
            </div>
            {regressionProgress && <p className="test-lab-note" aria-live="polite">{regressionProgress}</p>}
            {comparison && <div className="comparison-summary"><b>{comparison.summary.verdict.replaceAll("_"," ")}</b><span>{comparison.summary.regressions} regressions</span><span>{comparison.summary.improvements} improvements</span><div>{comparison.scenarios.map(s => <small key={s.scenario_id}>{s.scenario_id}: {s.score_delta === null ? "No comparable score" : (s.score_delta > 0 ? "+" : "") + s.score_delta + " points"} {s.regressed ? "· Regression" : s.improved ? "· Improved" : ""}</small>)}</div></div>}
          </div>
        </section>

        <AgentKnowledgePanel employeeId={id} />
        <AgentToolConfigurationPanel employeeId={id} />
        <AgentToolSandboxPanel employeeId={id} />
        <AgentToolApprovalsPanel employeeId={id} />

        <section className="agent-settings-card readiness-card">
          <div className="agent-card-heading"><div><span>READY CHECK</span><h2>Launch readiness</h2></div><p>The platform checks the employee automatically before activation.</p></div>
          {readinessLoading ? <p className="readiness-summary">Checking configuration…</p> : !readiness ? <p className="readiness-summary">Readiness information is temporarily unavailable. Try refreshing this page.</p> : <>
            <div className={readiness.ready ? "readiness-summary ready" : "readiness-summary blocked"}>{readiness.ready ? "Ready for activation" : "Activation is blocked until required items are complete."}</div>
            <div className="readiness-checks">{readiness.checks.map(check => <div className="readiness-row" key={check.key}><span className={check.passed ? "readiness-icon pass" : check.required ? "readiness-icon fail" : "readiness-icon optional"}>{check.passed ? "✓" : check.required ? "!" : "○"}</span><div><b>{check.label}</b><small>{check.detail}</small></div><em>{check.passed ? "Ready" : check.required ? "Required" : "Recommended"}</em></div>)}</div>
            <p className="readiness-footnote">Live AI testing is reported only when the real runtime is enabled. No simulated answers are counted as a successful test.</p>
          </>}
        </section>

        <form onSubmit={save}>
          <section className="agent-settings-card">
            <div className="agent-card-heading"><div><span>01</span><h2>Identity & role</h2></div><p>Define the employee's place in your company.</p></div>
            <div className="agent-form-grid">
              <label>Employee name<input value={name} onChange={e => setName(e.target.value)} minLength={2} maxLength={80} required /></label>
              <label>Role<input value={roles[agent.agent_type] || agent.agent_type} disabled /></label>
              <label className="full">Description<textarea value={description} onChange={e => setDescription(e.target.value)} maxLength={2000} rows={3} placeholder="What is this employee responsible for?" /></label>
            </div>
          </section>

          <section className="agent-settings-card">
            <div className="agent-card-heading"><div><span>02</span><h2>Instructions & behaviour</h2></div><p>Give the employee clear operating rules and a consistent voice.</p></div>
            <label className="agent-field">Core instructions<textarea className="agent-instructions" value={instructions} onChange={e => setInstructions(e.target.value)} maxLength={20000} rows={10} placeholder={"You are an AI employee at our company.\n\nYour responsibilities:\n- ...\n\nRules:\n- ...\n\nWhen you do not know an answer, ask for clarification or hand over to a human."} /></label>
            <div className="agent-form-grid two">
              <label>Communication style<select value={tone} onChange={e => setTone(e.target.value)}><option value="professional">Professional</option><option value="friendly">Friendly & warm</option><option value="concise">Concise & direct</option><option value="consultative">Consultative</option><option value="empathetic">Empathetic</option></select></label>
              <label>Response language<select value={language} onChange={e => setLanguage(e.target.value)}><option value="auto">Detect customer language</option><option value="en">English</option><option value="ar">Arabic</option><option value="fr">French</option><option value="ar,en">Arabic & English</option><option value="ar,fr">Arabic & French</option></select></label>
            </div>
          </section>

          <section className="agent-settings-card">
            <div className="agent-card-heading"><div><span>03</span><h2>AI model configuration</h2></div><p>Control response generation and output limits.</p></div>
            <div className="agent-form-grid">
              <label>Model<select value={model} onChange={e => setModel(e.target.value)}><option value="gpt-5-mini">GPT-5 mini</option><option value="gpt-5">GPT-5</option><option value="gpt-4.1-mini">GPT-4.1 mini</option></select><small>Availability depends on the connected AI provider and workspace plan.</small></label>
              <label>Maximum output tokens<input type="number" min={1} max={16000} value={tokens} onChange={e => setTokens(Number(e.target.value))} /></label>
              <label className="full">Creativity <strong className="agent-range-value">{temperature.toFixed(1)}</strong><input className="agent-range" type="range" min={0} max={2} step={0.1} value={temperature} onChange={e => setTemperature(Number(e.target.value))} /><small>Lower values produce more consistent answers. Higher values allow more variation.</small></label>
            </div>
          </section>

          <section className="agent-settings-card compact">
            <div className="agent-card-heading"><div><span>04</span><h2>Lifecycle</h2></div><p>Control whether this employee is available to work.</p></div>
            <label className="agent-field">Employee status<select value={status} onChange={e => setStatus(e.target.value)}><option value="draft">Draft</option><option value="active" disabled={!readiness?.ready}>Active</option><option value="paused">Paused</option></select></label>
            <div className="agent-version-note"><b>Configuration history</b><p>Every saved configuration is preserved. Restoring a snapshot creates a new version instead of overwriting history.</p></div>
            <div className="agent-history-list"><div className="agent-history-title">Version history <span>{versions.length} versions</span></div>{versions.length === 0 ? <p className="agent-history-empty">No saved versions yet.</p> : versions.map(version => <div className="agent-history-row" key={version.id}><div><b>Version {version.version_number}</b><small>{new Date(version.created_at).toLocaleString()} · {version.model_name || "Default model"}{version.id === currentVersionId ? " · Current" : ""}</small></div>{version.id !== currentVersionId && <button type="button" className="agent-button" disabled={!!restoring || saving} onClick={() => restoreVersion(version.id)}>{restoring === version.id ? "Restoring…" : "Restore"}</button>}</div>)}</div>
          </section>

          <div className="agent-save-bar">
            <button type="button" className="agent-button danger" disabled={saving} onClick={archive}>Archive employee</button>
            <div><button type="button" className="agent-button" onClick={() => router.push("/workforce")}>Cancel</button><button type="submit" className="agent-button primary" disabled={saving}>{saving ? "Saving…" : "Save configuration"}</button></div>
          </div>
        </form>
      </div>
      <style jsx>{`
        .test-lab-card{border-color:#dce6e9}.quality-tools-grid{display:grid;grid-template-columns:1fr 1fr;gap:18px;margin-top:24px;padding-top:20px;border-top:1px solid #e9eef0}.test-case-builder,.test-case-library{display:flex;flex-direction:column;gap:10px}.test-case-builder label,.quality-compare-controls label{display:flex;flex-direction:column;gap:5px;font-size:11px;color:#50616b}.test-case-builder input,.test-case-builder textarea,.test-case-builder select,.suite-create input,.quality-compare-controls select{width:100%;border:1px solid #dfe6e9;border-radius:8px;padding:9px 10px;background:#fff;color:#33444d;font:inherit;font-size:12px}.test-case-builder textarea{resize:vertical;line-height:1.5}.test-case-builder label small{font-size:10px;color:#87939a}.test-case-row,.quality-history-row{display:flex;align-items:center;gap:10px;justify-content:space-between;padding:10px 0;border-bottom:1px solid #edf0f1}.test-case-row>label{display:flex;align-items:center;gap:9px;flex:1}.test-case-row b,.quality-history-row b{display:block;font-size:11px;color:#344650}.test-case-row small,.quality-history-row small{display:block;font-size:10px;color:#87939a;margin-top:3px}.test-case-row .agent-button{font-size:10px;padding:6px 9px}.suite-create{display:flex;gap:8px;margin-top:8px}.suite-create .agent-button{white-space:nowrap}.quality-alert-row{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:10px 0;border-bottom:1px solid #edf0f1}.quality-alert-row b{display:block;font-size:11px;color:#344650}.quality-alert-row small{display:block;font-size:10px;color:#87939a;margin-top:3px}.quality-alerts,.quality-history,.quality-compare{margin-top:22px;padding-top:18px;border-top:1px solid #e9eef0}.quality-status{font-size:9px;text-transform:uppercase;padding:5px 7px;border-radius:6px;background:#eef1f3;color:#687780}.quality-status.passed{background:#e8f4ed;color:#28785d}.quality-status.failed{background:#fff0ed;color:#a44e45}.quality-status.blocked{background:#fff4e3;color:#93621d}.quality-history-row>strong{font-size:12px;color:#354650}.quality-history-row a{color:#344650;text-decoration:none}.quality-history-row a:hover{text-decoration:underline}.quality-compare-controls{display:grid;grid-template-columns:1fr 1fr auto;gap:10px;align-items:end}.comparison-summary{margin-top:12px;padding:13px;background:#f6f8f9;border-radius:9px;display:flex;flex-wrap:wrap;gap:12px;font-size:11px;color:#53636c}.comparison-summary div{flex-basis:100%;display:grid;gap:5px}.comparison-summary small{font-size:10px}.test-language-switch{display:flex;align-items:center;gap:7px;margin:14px 0 0}.test-language-switch span{font-size:9px;letter-spacing:.08em;color:#7b8a92;margin-right:5px}.test-language-switch button{border:1px solid #e2e8eb;background:#fff;color:#5d6b73;border-radius:7px;padding:7px 11px;font-size:11px;cursor:pointer}.test-language-switch button.selected{background:#edf4f5;border-color:#6e919a;color:#294b55;font-weight:700}.test-lab-grid{display:grid;grid-template-columns:minmax(0,1fr) minmax(260px,.9fr);gap:16px;margin-top:18px}.test-scenarios{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}.test-scenario{display:flex;flex-direction:column;align-items:flex-start;text-align:left;gap:5px;padding:12px;border:1px solid #e5eaed;border-radius:9px;background:#fff;color:#344650;cursor:pointer}.test-scenario.selected{border-color:#5d8792;background:#f2f7f8;box-shadow:inset 0 0 0 1px #5d8792}.test-scenario span,.test-preview-label,.test-message-block span,.test-result-heading>div>span{font-size:9px;letter-spacing:.08em;color:#7b8a92;text-transform:uppercase}.test-scenario b{font-size:12px}.test-scenario small{font-size:10px;line-height:1.45;color:#839099}.test-preview{padding:15px;border-radius:10px;background:#f7f9fa;border:1px solid #edf0f2}.test-preview>p{font-size:12px;line-height:1.6;color:#344650;margin:8px 0 16px}.test-criteria{font-size:11px;color:#52636d}.test-criteria ul,.test-evaluation ul{padding-left:18px;line-height:1.7;margin:7px 0}.test-run-button{width:100%;margin-top:14px}.test-lab-note{display:block;font-size:10px;line-height:1.55;color:#89959b;margin-top:10px}.test-metrics{display:flex;flex-wrap:wrap;gap:8px;margin-top:12px}.test-metrics span{font-size:10px;color:#75838a;background:#f4f6f7;border-radius:7px;padding:7px 9px}.test-metrics b{color:#3b4d56;margin-left:4px}.test-result{margin-top:18px;border-top:1px solid #e8edef;padding-top:16px}.test-result-heading{display:flex;align-items:center;justify-content:space-between;gap:12px}.test-result-heading h3{font-size:16px;margin:5px 0;color:#253640}.test-score{font-size:17px;padding:8px 11px;border-radius:8px}.test-score.pass{background:#eaf5ef;color:#287a60}.test-score.fail{background:#fff0ed;color:#a34f45}.test-score.pending{background:#f0f2f3;color:#65737b;font-size:11px}.test-message-block{padding:12px 14px;background:#f7f9fa;border:1px solid #edf0f2;border-radius:9px;margin-top:10px}.test-message-block.employee{background:#f1f7f5}.test-message-block p{font-size:12px;line-height:1.65;white-space:pre-wrap;color:#344650;margin:7px 0 0}.test-evaluation{margin-top:13px;font-size:11px;color:#52636d}.test-evaluation>b{color:#344650;font-size:13px}.test-evaluation>p{line-height:1.6}.test-evaluation small{font-weight:700;color:#71818a}.test-alert{margin-top:14px}
        .tool-sandbox-card{border-color:#dce6e9}.sandbox-mode-note{display:flex;gap:12px;align-items:center;padding:12px 14px;border:1px solid #dce6e9;border-radius:9px;background:#f7fafb;margin:16px 0}.sandbox-mode-note b{font-size:12px;color:#287a60;text-transform:uppercase;letter-spacing:.06em}.sandbox-mode-note span,.sandbox-form>p,.sandbox-preview p{font-size:12px;color:#64747d}.sandbox-form{display:flex;flex-direction:column;gap:14px}.sandbox-form>label,.sandbox-fields label{display:flex;flex-direction:column;gap:6px;font-size:12px;font-weight:600;color:#34454d}.sandbox-form input,.sandbox-form select,.sandbox-form textarea{width:100%;border:1px solid #dce4e7;border-radius:8px;padding:10px 12px;font:inherit;background:#fff;color:#26363e}.sandbox-fields{display:grid;grid-template-columns:1fr 1fr;gap:14px}.sandbox-fields label em{font-style:normal;color:#b46b38;font-size:10px}.sandbox-fields label small{font-weight:400;color:#7b898f}.sandbox-preview{margin-top:18px;padding:18px;border:1px solid #dce6e9;border-radius:10px;background:#fbfcfc}.sandbox-preview ol{padding-left:20px;color:#46565e;font-size:12px;line-height:1.8}.sandbox-effects{display:flex;gap:8px;flex-wrap:wrap;margin:12px 0}.sandbox-effects span{padding:8px 10px;background:#f0f4f5;border-radius:7px;font-size:11px;text-transform:capitalize}.sandbox-preview details{margin-top:12px;font-size:12px}.sandbox-preview pre{white-space:pre-wrap;overflow-wrap:anywhere;background:#f1f4f5;padding:12px;border-radius:8px}@media(max-width:720px){.sandbox-fields{grid-template-columns:1fr}}.sandbox-trace{display:grid;gap:10px;padding-left:24px;margin:12px 0}.sandbox-trace li{padding:10px 12px;border:1px solid #e7edef;border-radius:8px;display:flex;align-items:flex-start;justify-content:space-between;gap:12px}.sandbox-trace li>span{display:grid;gap:5px;min-width:0}.sandbox-trace li b{font-size:11px;color:#344650}.sandbox-trace li small{font-size:10px;line-height:1.5;color:#7c8991}.sandbox-trace li em{font-size:9px;font-style:normal;text-transform:uppercase;font-weight:700;white-space:nowrap}.sandbox-trace li em.passed{color:#287a60}.sandbox-trace li em.failed{color:#a34f45}.sandbox-trace li em.skipped,.sandbox-trace li em.blocked{color:#93621d}.readiness-card{border-color:#dce6e9}.readiness-summary{font-size:12px;padding:12px 14px;border-radius:8px;background:#f3f6f7;color:#52636d}.readiness-summary.ready{background:#edf7f1;color:#287a60}.readiness-summary.blocked{background:#fff6ed;color:#93613c}.readiness-checks{display:grid;gap:0;margin-top:12px}.readiness-row{display:flex;align-items:center;gap:12px;padding:12px 2px;border-bottom:1px solid #edf0f2}.readiness-icon{width:23px;height:23px;border-radius:50%;display:grid;place-items:center;font-size:12px;font-weight:700;flex-shrink:0}.readiness-icon.pass{background:#eaf5ef;color:#287a60}.readiness-icon.fail{background:#fff0ed;color:#a34f45}.readiness-icon.optional{background:#f0f2f3;color:#89959c}.readiness-row>div{flex:1;min-width:0}.readiness-row b,.readiness-row small{display:block}.readiness-row b{font-size:12px;color:#344650}.readiness-row small{font-size:10px;line-height:1.5;color:#84919a;margin-top:4px}.readiness-row em{font-size:9px;font-style:normal;color:#839099;white-space:nowrap}.readiness-footnote{font-size:10px;color:#87939b;line-height:1.6;margin:13px 0 0}
        @media(max-width:720px){.test-lab-grid,.quality-tools-grid{grid-template-columns:1fr}.quality-compare-controls{grid-template-columns:1fr 1fr}.test-scenarios{grid-template-columns:1fr 1fr}}@media(max-width:430px){.test-scenarios{grid-template-columns:1fr}.test-result-heading{align-items:flex-start}}
        .agent-settings-shell{min-height:100vh;background:#f5f7f8;color:#18212b;padding:38px 24px 70px;font-family:Arial,sans-serif}
        .agent-settings-wrap{max-width:980px;margin:0 auto}.agent-settings-top{display:flex;justify-content:space-between;align-items:center;margin-bottom:32px}
        .agent-back{color:#526d7c;text-decoration:none;font-size:13px;font-weight:600}.agent-status{font-size:11px;text-transform:capitalize;padding:7px 12px;border-radius:30px;background:#eef1f3;color:#60717c}.status-active{background:#e7f3ec;color:#287a60}
        .agent-settings-heading{display:flex;justify-content:space-between;align-items:flex-end;gap:20px;margin-bottom:26px}.agent-kicker{font-size:10px;letter-spacing:1.7px;font-weight:700;color:#8a969e}.agent-settings-heading h1{font-size:32px;letter-spacing:-1px;margin:10px 0 7px}.agent-settings-heading p{color:#77858e;font-size:13px;margin:0}
        .agent-heading-actions{display:flex;gap:9px}.agent-settings-card{background:white;border:1px solid #e5eaed;border-radius:12px;padding:25px 27px;margin:15px 0}.agent-card-heading{margin-bottom:22px}.agent-card-heading>div{display:flex;align-items:center;gap:12px}.agent-card-heading span{font-size:10px;color:#8297a2;font-weight:700}.agent-card-heading h2{font-size:17px;margin:0;letter-spacing:-.3px}.agent-card-heading p{font-size:12px;color:#87939b;margin:7px 0 0 25px}
        .agent-form-grid{display:grid;grid-template-columns:1fr 1fr;gap:18px}.agent-form-grid.two{margin-top:19px}.agent-form-grid label,.agent-field{display:flex;flex-direction:column;gap:8px;font-size:12px;font-weight:700;color:#44545e}.agent-form-grid .full{grid-column:1/-1}
        .agent-form-grid input,.agent-form-grid select,.agent-form-grid textarea,.agent-field select,.agent-field textarea{width:100%;border:1px solid #dfe6e9;border-radius:7px;padding:11px 12px;background:#fff;color:#24333c;font:13px Arial,sans-serif;outline:none}.agent-form-grid input:focus,.agent-form-grid select:focus,.agent-form-grid textarea:focus,.agent-field select:focus{border-color:#7595a5;box-shadow:0 0 0 3px #edf3f5}
        .agent-form-grid input:disabled{background:#f6f8f9;color:#7d8990}.agent-form-grid small{font-size:10px;line-height:1.5;color:#8a969e;font-weight:400}.agent-instructions{line-height:1.65;resize:vertical;min-height:180px}.agent-field{display:block}.agent-field textarea{margin-top:9px;resize:vertical}.agent-range{padding:0!important;accent-color:#315b70}.agent-range-value{float:right;color:#315b70}
        .agent-button{border:1px solid #dce4e8;background:white;color:#3d5663;border-radius:7px;padding:10px 14px;font-size:12px;font-weight:700;cursor:pointer}.agent-button.primary{background:#294a5b;border-color:#294a5b;color:white}.agent-button.danger{color:#a04e4e;border-color:#eadada}.agent-button:disabled{opacity:.55;cursor:wait}
        .agent-save-bar{display:flex;justify-content:space-between;align-items:center;gap:12px;padding:8px 0}.agent-save-bar>div{display:flex;gap:9px}.agent-alert{border-radius:8px;padding:12px 15px;font-size:12px;margin:12px 0}.agent-alert.error{background:#fff2f0;color:#9d4841;border:1px solid #f0d5d1}.agent-alert.success{background:#eef7f1;color:#287a60;border:1px solid #d5eadc}
        .agent-history-list{margin-top:18px;border:1px solid #e8edef;border-radius:9px;overflow:hidden}.agent-history-title{display:flex;justify-content:space-between;padding:13px 15px;font-size:12px;font-weight:700;background:#f8fafb}.agent-history-title span{font-size:10px;color:#83919a;font-weight:500}.agent-history-row{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:13px 15px;border-top:1px solid #edf0f2}.agent-history-row b{display:block;font-size:12px}.agent-history-row small{display:block;color:#87939b;font-size:10px;margin-top:5px}.agent-history-empty{padding:0 15px;color:#87939b;font-size:11px}.agent-version-note{margin-top:22px;padding:15px 17px;border-radius:8px;background:#f4f7f8}.agent-version-note b{font-size:12px}.agent-version-note p{font-size:11px;color:#7c8991;line-height:1.6;margin:6px 0 0}.agent-settings-loading{max-width:980px;margin:15vh auto;color:#77858e}
        .agent-approvals-card{border:1px solid #e1e8eb;border-radius:12px;background:#fff;padding:22px;margin:18px 0}.agent-approvals-head{display:flex;justify-content:space-between;align-items:flex-start;gap:16px}.agent-approvals-eyebrow{font-size:9px;letter-spacing:.14em;font-weight:800;color:#87969d}.agent-approvals-head h3{font-size:18px;color:#293d47;margin:5px 0}.agent-approvals-head p{font-size:11px;color:#7d8b92;line-height:1.6;max-width:540px;margin:0}.agent-approvals-head button,.agent-approval-actions button{border:1px solid #d9e2e5;border-radius:7px;padding:8px 12px;background:#fff;color:#3b5662;font-size:11px;font-weight:700;cursor:pointer}.agent-approvals-list{display:grid;gap:9px;margin-top:16px}.agent-approval-row{border:1px solid #edf0f2;border-radius:9px;padding:13px 14px}.agent-approval-main{display:flex;align-items:center;justify-content:space-between;gap:12px}.agent-approval-main strong,.agent-approval-main small{display:block}.agent-approval-main strong{font-size:12px;color:#334a55}.agent-approval-main small,.agent-approval-expiry{font-size:10px;color:#87949b;margin-top:5px}.agent-approval-status{font-size:9px;text-transform:uppercase;letter-spacing:.06em;font-weight:800;padding:5px 8px;border-radius:20px;background:#f1f3f4;color:#69777e}.agent-approval-status.pending{background:#fff5e8;color:#9b6728}.agent-approval-status.approved{background:#edf6f0;color:#317657}.agent-approval-status.rejected{background:#fff0ed;color:#a34f45}.agent-approval-status.consumed{background:#edf2f7;color:#536b84}.agent-knowledge-card{border:1px solid #e1e8eb;border-radius:12px;background:#fff;padding:22px;margin:18px 0}.agent-knowledge-head{display:flex;justify-content:space-between;align-items:flex-start;gap:16px}.agent-knowledge-head>div>span{font-size:9px;letter-spacing:.14em;font-weight:800;color:#87969d}.agent-knowledge-head h3{font-size:18px;color:#293d47;margin:5px 0}.agent-knowledge-head p{font-size:11px;color:#7d8b92;line-height:1.6;max-width:580px;margin:0}.agent-knowledge-count{font-size:10px;font-weight:700;color:#536975;background:#f1f5f6;border-radius:20px;padding:6px 9px;white-space:nowrap}.agent-knowledge-form{border:1px solid #edf0f2;border-radius:9px;padding:15px;margin-top:18px;background:#fbfcfc}.agent-knowledge-form-head{display:grid;gap:4px;margin-bottom:12px}.agent-knowledge-form-head b{font-size:12px;color:#344b56}.agent-knowledge-form-head small,.agent-knowledge-submit small{font-size:10px;color:#89969c;line-height:1.5}.agent-knowledge-input-grid{display:grid;grid-template-columns:1fr 1fr;gap:12px}.agent-knowledge-input-grid label,.agent-knowledge-file,.agent-knowledge-text{display:grid;gap:6px;font-size:10px;font-weight:700;color:#596e78}.agent-knowledge-input-grid input,.agent-knowledge-input-grid select,.agent-knowledge-file input,.agent-knowledge-text textarea{width:100%;border:1px solid #dfe6e8;border-radius:7px;padding:9px 10px;background:#fff;color:#354b55;font:inherit;font-weight:400;min-width:0}.agent-knowledge-file{margin-top:12px}.agent-knowledge-file input{font-size:10px}.agent-knowledge-file small{font-size:10px;color:#536975;font-weight:500}.agent-knowledge-text{margin-top:12px}.agent-knowledge-text textarea{resize:vertical;line-height:1.6}.agent-knowledge-submit{display:flex;align-items:center;justify-content:space-between;gap:12px;margin-top:12px}.agent-knowledge-submit button{border:1px solid #294a5b;border-radius:7px;padding:9px 13px;background:#294a5b;color:white;font-size:10px;font-weight:700;cursor:pointer;white-space:nowrap}.agent-knowledge-submit button:disabled{opacity:.45;cursor:not-allowed}.agent-knowledge-list{display:grid;margin-top:14px}.agent-knowledge-row{display:flex;align-items:center;gap:12px;border-top:1px solid #edf0f2;padding:12px 2px}.agent-knowledge-file-icon{width:34px;height:34px;display:grid;place-items:center;border-radius:8px;background:#f1f5f6;color:#48616d;font-size:9px;font-weight:800;flex-shrink:0}.agent-knowledge-copy{display:grid;gap:3px;min-width:0;flex:1}.agent-knowledge-copy strong{font-size:11px;color:#334a55;overflow-wrap:anywhere}.agent-knowledge-copy small,.agent-knowledge-copy em{font-size:9px;color:#87949b;font-style:normal}.agent-knowledge-status{font-size:9px;text-transform:uppercase;letter-spacing:.05em;font-weight:800;color:#7d8990}.agent-knowledge-status.ready{color:#2d8062}.agent-knowledge-row button{border:1px solid #e1e6e8;border-radius:6px;background:white;padding:6px 9px;color:#8a5a54;font-size:9px;font-weight:700;cursor:pointer}.agent-knowledge-row button:disabled{opacity:.5}.agent-knowledge-empty,.agent-knowledge-footnote{font-size:10px;color:#87949b;line-height:1.6;margin:13px 0}.agent-knowledge-footnote{border-top:1px solid #edf0f2;padding-top:10px;margin-bottom:0}.agent-knowledge-error,.agent-knowledge-notice{font-size:10px;padding:10px 12px;border-radius:7px;margin:12px 0 0}.agent-knowledge-error{background:#fff2f0;color:#9d4841}.agent-knowledge-notice{background:#eef7f1;color:#287a60}
.agent-tools-config-card{border:1px solid #e1e8eb;border-radius:12px;background:#fff;padding:22px;margin:18px 0}.agent-tools-config-head{display:flex;justify-content:space-between;align-items:flex-start;gap:16px}.agent-tools-config-head>div>span{font-size:9px;letter-spacing:.14em;font-weight:800;color:#87969d}.agent-tools-config-head h3{font-size:18px;color:#293d47;margin:5px 0}.agent-tools-config-head p{font-size:11px;color:#7d8b92;line-height:1.6;max-width:560px;margin:0}.agent-tools-config-head button{border:1px solid #d9e2e5;border-radius:7px;padding:8px 12px;background:#fff;color:#3b5662;font-size:11px;font-weight:700;cursor:pointer}.agent-tools-config-list{display:grid;gap:0;margin-top:14px}.agent-tool-config-row{display:flex;justify-content:space-between;align-items:center;gap:16px;padding:13px 2px;border-top:1px solid #edf0f2}.agent-tool-config-copy{display:grid;gap:4px;min-width:0}.agent-tool-config-copy strong{font-size:12px;color:#334a55}.agent-tool-config-copy small{font-size:10px;color:#7d8b92;line-height:1.5}.agent-tool-config-copy em{font-size:9px;color:#96a1a6;font-style:normal}.agent-tool-config-control{display:grid;justify-items:center;gap:4px;flex-shrink:0}.agent-tool-config-control input{width:17px;height:17px;accent-color:#294a5b}.agent-tool-config-control small{font-size:9px;color:#7b8990}.agent-tool-config-empty,.agent-tools-config-footnote{font-size:11px;color:#849199;margin:16px 0 0}.agent-tools-config-error,.agent-tools-config-notice{font-size:11px;padding:10px 12px;border-radius:7px;margin:12px 0 0}.agent-tools-config-error{background:#fff2f0;color:#9d4841}.agent-tools-config-notice{background:#eef7f1;color:#287a60}
.agent-approval-preview{margin-top:10px;border-top:1px solid #edf0f2;padding-top:9px}.agent-approval-preview summary{font-size:10px;color:#536975;font-weight:700;cursor:pointer}.agent-approval-preview pre{white-space:pre-wrap;overflow-wrap:anywhere;background:#f6f8f9;border-radius:7px;padding:10px;font-size:10px;line-height:1.5;color:#52636d;max-height:240px;overflow:auto}.agent-approval-actions{display:flex;gap:8px;margin-top:10px}.agent-approval-actions button:first-child{background:#294a5b;color:white;border-color:#294a5b}.agent-approval-actions button.secondary{color:#9b514b}.agent-approval-actions button:disabled,.agent-approvals-head button:disabled{opacity:.55;cursor:wait}.agent-approvals-empty,.agent-approvals-footnote{font-size:11px;color:#849199;margin:16px 0 0}.agent-approvals-error,.agent-approvals-notice{font-size:11px;padding:10px 12px;border-radius:7px;margin:12px 0 0}.agent-approvals-error{background:#fff2f0;color:#9d4841}.agent-approvals-notice{background:#eef7f1;color:#287a60}
        @media(max-width:700px){.agent-settings-shell{padding:23px 14px 45px}.agent-settings-heading{align-items:flex-start;flex-direction:column}.agent-settings-heading h1{font-size:26px}.agent-settings-card{padding:20px 17px}.agent-form-grid{grid-template-columns:1fr}.agent-form-grid .full{grid-column:auto}.agent-save-bar{align-items:stretch;flex-direction:column-reverse}.agent-save-bar>div{justify-content:flex-end}.agent-heading-actions{width:100%}}
      `}</style>
    </main>
  );
}
