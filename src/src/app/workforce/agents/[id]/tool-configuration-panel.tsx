"use client";

import { useCallback, useEffect, useState } from "react";

type ToolSetting = { key: string; label: string; description: string; enabled: boolean; execution_mode: "approval_required" | "automatic" };

export default function AgentToolConfigurationPanel({ employeeId }: { employeeId: string }) {
  const [tools, setTools] = useState<ToolSetting[]>([]);
  const [canConfigure, setCanConfigure] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const refresh = useCallback(async () => {
    try {
      const response = await fetch(`/api/agents/${encodeURIComponent(employeeId)}/tools`, { cache: "no-store" });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not load employee tools.");
      setTools(Array.isArray(data.tools) ? data.tools : []);
      setCanConfigure(data.can_configure === true);
      setError("");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not load employee tools.");
    } finally {
      setLoading(false);
    }
  }, [employeeId]);

  useEffect(() => { void refresh(); }, [refresh]);

  async function setEnabled(toolKey: string, enabled: boolean) {
    setBusy(toolKey);
    setError("");
    setNotice("");
    try {
      const response = await fetch(`/api/agents/${encodeURIComponent(employeeId)}/tools`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ tool_key: toolKey, enabled }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not update this tool.");
      setTools((current) => current.map((tool) => tool.key === toolKey ? { ...tool, enabled } : tool));
      setNotice(`${data.tool.tool_key} ${enabled ? "enabled" : "disabled"}.`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not update this tool.");
    } finally {
      setBusy(null);
    }
  }

  async function setExecutionMode(toolKey: string, execution_mode: "approval_required" | "automatic") {
    setBusy(toolKey);
    setError("");
    setNotice("");
    try {
      const response = await fetch(`/api/agents/${encodeURIComponent(employeeId)}/tools`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ tool_key: toolKey, execution_mode }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not update execution mode.");
      setTools((current) => current.map((tool) => tool.key === toolKey ? { ...tool, execution_mode } : tool));
      setNotice(`${toolKey}: ${execution_mode === "automatic" ? "automatic execution enabled" : "owner/admin approval required"}.`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not update execution mode.");
    } finally {
      setBusy(null);
    }
  }

  return (
    <section className="agent-tools-config-card">
      <div className="agent-tools-config-head">
        <div>
          <span>EMPLOYEE CAPABILITIES</span>
          <h3>Business tools</h3>
          <p>Choose what this employee can access and which low-risk actions it may complete automatically. High-impact actions remain approval-based.</p>
        </div>
        <button type="button" onClick={() => void refresh()} disabled={loading || !!busy}>Refresh</button>
      </div>
      {error && <p className="agent-tools-config-error" role="alert">{error}</p>}
      {notice && <p className="agent-tools-config-notice" role="status">{notice}</p>}
      {loading ? <p className="agent-tools-config-empty">Loading available tools…</p> :
        <div className="agent-tools-config-list">
          {tools.map((tool) => (
            <div className="agent-tool-config-row" key={tool.key}>
              <span className="agent-tool-config-copy">
                <strong>{tool.label}</strong>
                <small>{tool.description}</small>
                <em>{tool.key}</em>
                <span className="agent-tool-mode-control">
                  <small>Execution policy</small>
                  <select
                    value={tool.execution_mode}
                    disabled={!canConfigure || !tool.enabled || busy === tool.key || tool.key === "orders.create"}
                    onChange={(event) => void setExecutionMode(tool.key, event.target.value as "approval_required" | "automatic")}
                    aria-label={`Execution policy for ${tool.label}`}
                  >
                    <option value="approval_required">Require approval</option>
                    <option value="automatic">Run automatically</option>
                  </select>
                  {tool.key === "orders.create" && <small>Orders always require approval.</small>}
                </span>
              </span>
              <span className="agent-tool-config-control">
                <input
                  type="checkbox"
                  checked={tool.enabled}
                  disabled={!canConfigure || busy === tool.key}
                  onChange={(event) => void setEnabled(tool.key, event.target.checked)}
                  aria-label={`Enable ${tool.label}`}
                />
                <small>{busy === tool.key ? "Saving…" : tool.enabled ? "Enabled" : "Off"}</small>
              </span>
            </div>
          ))}
        </div>
      }
      {!canConfigure && !loading && <p className="agent-tools-config-footnote">Only workspace owners and admins can change employee tool access.</p>}
    </section>
  );
}
