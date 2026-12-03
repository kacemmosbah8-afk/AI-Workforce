"use client";

import { useEffect, useMemo, useState, type FormEvent } from "react";

type SandboxField = { name: string; type: "string" | "uuid" | "integer" | "number" | "array"; required: boolean; description: string };
type SandboxTool = { key: string; label: string; description: string; fields: SandboxField[]; configured: boolean; available_in_sandbox: boolean };
type SimulationCase = "success" | "not_found" | "permission_denied" | "provider_unavailable" | "conflict";
type Preview = { mode: string; simulation: boolean; simulation_case: SimulationCase; simulation_label: string; tool_key: string; tool_label: string; status: string; input: Record<string, unknown>; trace: Array<{ step: number; label: string; status: string; detail: string }>; effects: Record<string, number>; notice: string };

export default function AgentToolSandboxPanel({ employeeId }: { employeeId: string }) {
  const [tools, setTools] = useState<SandboxTool[]>([]);
  const [selected, setSelected] = useState("");
  const [simulationCase, setSimulationCase] = useState<SimulationCase>("success");
  const [values, setValues] = useState<Record<string, string>>({});
  const [preview, setPreview] = useState<Preview | null>(null);
  const [loading, setLoading] = useState(true);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState("");
  const [loaded, setLoaded] = useState(false);

  const activeTool = useMemo(() => tools.find((tool) => tool.key === selected) ?? null, [tools, selected]);

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const response = await fetch(`/api/agents/${encodeURIComponent(employeeId)}/tool-sandbox`, { cache: "no-store" });
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || "Could not load sandbox capabilities.");
        if (!alive) return;
        setTools(data.tools || []);
        setSelected((data.tools || []).find((tool: SandboxTool) => tool.configured)?.key || (data.tools || [])[0]?.key || "");
        setLoaded(true);
      } catch (cause) {
        if (alive) setError(cause instanceof Error ? cause.message : "Could not load sandbox capabilities.");
      } finally {
        if (alive) setLoading(false);
      }
    })();
    return () => { alive = false; };
  }, [employeeId]);

  useEffect(() => {
    setValues({});
    setPreview(null);
    setError("");
  }, [selected]);

  async function runPreview(event: FormEvent) {
    event.preventDefault();
    if (!activeTool) return;
    setRunning(true); setError(""); setPreview(null);
    try {
      const input: Record<string, unknown> = {};
      for (const field of activeTool.fields) {
        const raw = values[field.name] ?? "";
        if (!raw.trim()) {
          if (field.required) throw new Error(`Please complete ${field.name.replaceAll("_", " ")}.`);
          continue;
        }
        if (field.type === "array") {
          try { input[field.name] = JSON.parse(raw); } catch { throw new Error(`${field.name} must be valid JSON.`); }
        } else if (field.type === "integer" || field.type === "number") {
          const number = Number(raw);
          if (!Number.isFinite(number) || (field.type === "integer" && !Number.isSafeInteger(number))) throw new Error(`${field.name} must be a valid ${field.type === 'integer' ? 'whole number' : 'number'}.`);
          input[field.name] = number;
        } else input[field.name] = raw.trim();
      }
      const response = await fetch(`/api/agents/${encodeURIComponent(employeeId)}/tool-sandbox`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ tool_key: activeTool.key, input, simulation_case: simulationCase }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Sandbox preview failed.");
      setPreview(data.simulation);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Sandbox preview failed.");
    } finally {
      setRunning(false);
    }
  }

  return <section className="agent-settings-card readiness-card tool-sandbox-card">
    <div className="agent-card-heading"><div><span>SAFE TOOL SANDBOX</span><h2>Preview business actions</h2></div><p>Validate employee tool inputs without changing customer records, sending messages or calling external services.</p></div>
    {loading ? <p className="test-lab-note">Loading configured capabilities…</p> : error && !loaded ? <p className="agent-alert error">{error}</p> : <>
      <div className="sandbox-mode-note"><b>Dry-run only</b><span>All side effects are disabled in this environment.</span></div>
      <form className="sandbox-form" onSubmit={runPreview}>
        <label>Business action<select value={selected} onChange={(event) => setSelected(event.target.value)}>{tools.map((tool) => <option key={tool.key} value={tool.key}>{tool.label}{tool.configured ? "" : " · Not enabled"}</option>)}</select></label>
        {activeTool && <>
          <p className="test-lab-note">{activeTool.description}</p>
          <label>Failure scenario<select value={simulationCase} onChange={(event) => setSimulationCase(event.target.value as SimulationCase)}><option value="success">Successful path (live action blocked)</option><option value="not_found">Target not found</option><option value="permission_denied">Permission denied</option><option value="provider_unavailable">Provider unavailable</option><option value="conflict">Business rule conflict</option></select></label>
          {!activeTool.configured && <p className="test-lab-note">This capability is not enabled for live use. You can still validate its input and preview the safe execution plan here.</p>}
          <div className="sandbox-fields">{activeTool.fields.map((field) => <label key={field.name}>{field.name.replaceAll("_", " ")} {field.required ? <em>Required</em> : <small>Optional</small>}
            {field.type === "array" ? <textarea rows={3} value={values[field.name] || ""} onChange={(event) => setValues((current) => ({ ...current, [field.name]: event.target.value }))} placeholder='[{"product_id":"UUID","quantity":1}]' /> :
              <input type={field.type === "integer" || field.type === "number" ? "number" : "text"} value={values[field.name] || ""} onChange={(event) => setValues((current) => ({ ...current, [field.name]: event.target.value }))} placeholder={field.description} />}
            <small>{field.description}</small>
          </label>)}</div>
          <button className="agent-button primary" type="submit" disabled={running}>{running ? "Validating preview…" : "Run safe preview"}</button>
        </>}
      </form>
      {error && <div className="agent-alert error test-alert">{error}</div>}
      {preview && <div className="sandbox-preview">
        <div className="agent-card-heading"><div><span>DETERMINISTIC SIMULATION</span><h3>{preview.tool_label}</h3><p>{preview.simulation_label}</p></div><strong className="quality-status blocked">Dry run</strong></div>
        <p>{preview.notice}</p>
        <div className="sandbox-effects">{Object.entries(preview.effects).map(([key, value]) => <span key={key}>{key.replaceAll("_", " ")} <b>{value}</b></span>)}</div>
        <b>Execution trace</b><ol className="sandbox-trace">{preview.trace.map((step) => <li key={step.step}><span><b>{step.label}</b><small>{step.detail}</small></span><em className={step.status}>{step.status}</em></li>)}</ol>
        <details><summary>Validated input</summary><pre>{JSON.stringify(preview.input, null, 2)}</pre></details>
      </div>}
    </>}
  </section>;
}
