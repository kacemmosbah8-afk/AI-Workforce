"use client";

import { useEffect, useMemo, useState, type FormEvent } from "react";

type SandboxField = { name: string; type: "string" | "uuid" | "integer" | "array"; required: boolean; description: string };
type SandboxTool = { key: string; label: string; description: string; fields: SandboxField[]; configured: boolean; available_in_sandbox: boolean };
type Preview = { mode: string; tool_key: string; tool_label: string; status: string; input: Record<string, unknown>; planned_steps: string[]; effects: Record<string, number>; notice: string };

export default function AgentToolSandboxPanel({ employeeId }: { employeeId: string }) {
  const [tools, setTools] = useState<SandboxTool[]>([]);
  const [selected, setSelected] = useState("");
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
    if (!activeTool || !activeTool.configured) return;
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
        } else if (field.type === "integer") {
          const number = Number(raw);
          if (!Number.isSafeInteger(number)) throw new Error(`${field.name} must be a whole number.`);
          input[field.name] = number;
        } else input[field.name] = raw.trim();
      }
      const response = await fetch(`/api/agents/${encodeURIComponent(employeeId)}/tool-sandbox`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ tool_key: activeTool.key, input }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Sandbox preview failed.");
      setPreview(data.preview);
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
          {!activeTool.configured && <p className="test-lab-note">Enable this capability in the employee's tools before running a preview.</p>}
          <div className="sandbox-fields">{activeTool.fields.map((field) => <label key={field.name}>{field.name.replaceAll("_", " ")} {field.required ? <em>Required</em> : <small>Optional</small>}
            {field.type === "array" ? <textarea rows={3} value={values[field.name] || ""} onChange={(event) => setValues((current) => ({ ...current, [field.name]: event.target.value }))} placeholder='[{"product_id":"UUID","quantity":1}]' /> :
              <input type={field.type === "integer" ? "number" : "text"} value={values[field.name] || ""} onChange={(event) => setValues((current) => ({ ...current, [field.name]: event.target.value }))} placeholder={field.description} />}
            <small>{field.description}</small>
          </label>)}</div>
          <button className="agent-button primary" type="submit" disabled={running || !activeTool.configured}>{running ? "Validating preview…" : "Run safe preview"}</button>
        </>}
      </form>
      {error && <div className="agent-alert error test-alert">{error}</div>}
      {preview && <div className="sandbox-preview">
        <div className="agent-card-heading"><div><span>SIMULATION RESULT</span><h3>{preview.tool_label}</h3></div><strong className="quality-status blocked">Preview only</strong></div>
        <p>{preview.notice}</p>
        <div className="sandbox-effects">{Object.entries(preview.effects).map(([key, value]) => <span key={key}>{key.replaceAll("_", " ")} <b>{value}</b></span>)}</div>
        <b>Planned safe execution steps</b><ol>{preview.planned_steps.map((step, index) => <li key={index}>{step}</li>)}</ol>
        <details><summary>Validated input</summary><pre>{JSON.stringify(preview.input, null, 2)}</pre></details>
      </div>}
    </>}
  </section>;
}
