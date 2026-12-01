"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";

export default function IntegrationsPage() {
  const [channels, setChannels] = useState<any[]>([]);
  const [employees, setEmployees] = useState<any[]>([]);
  const [retellConfigured, setRetellConfigured] = useState(false);
  const [agentId, setAgentId] = useState("");
  const [retellAgentId, setRetellAgentId] = useState("");
  const [fromNumber, setFromNumber] = useState("");
  const [saving, setSaving] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const refresh = useCallback(async () => {
    const [integrationsResponse, retellResponse, agentsResponse] = await Promise.all([
      fetch("/api/integrations", { cache: "no-store" }),
      fetch("/api/integrations/retell", { cache: "no-store" }),
      fetch("/api/agents", { cache: "no-store" }),
    ]);
    if ([integrationsResponse, retellResponse, agentsResponse].some((response) => response.status === 401)) {
      window.location.href = "/auth/sign-in"; return;
    }
    const [integrations, retell, agents] = await Promise.all([
      integrationsResponse.json(), retellResponse.json(), agentsResponse.json(),
    ]);
    if ([integrationsResponse, retellResponse, agentsResponse].some((response) => !response.ok)) {
      throw new Error(integrations.error || retell.error || agents.error || "Could not load integrations.");
    }
    setChannels(integrations.channels || []);
    setEmployees(agents.agents || []);
    setRetellConfigured(retell.api_key_configured === true);
    if (!agentId && agents.agents?.length) setAgentId(agents.agents[0].id);
  }, [agentId]);

  useEffect(() => {
    void refresh().catch((cause) => setError(cause.message || "Could not load integrations."))
      .finally(() => setLoading(false));
  }, [refresh]);

  async function configureVoice(event: FormEvent) {
    event.preventDefault(); setSaving(true); setError(""); setNotice("");
    try {
      const response = await fetch("/api/integrations/retell", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ agent_id: agentId, retell_agent_id: retellAgentId.trim(), from_number: fromNumber.trim() }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Could not configure voice.");
      setNotice("Voice agent linked to the selected AI employee.");
      setRetellAgentId(""); await refresh();
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Could not configure voice."); }
    finally { setSaving(false); }
  }

  const whatsapp = channels.filter((channel) => channel.channel === "whatsapp");

  return (
    <main className="app-shell">
      <aside className="sidebar">
        <a className="brand" href="/workforce"><span className="brand-mark">W</span><span>workforce<span className="brand-dot">.</span></span></a>
        <div className="workspace-switch"><span className="workspace-avatar">W</span><span><b>Workspace</b><small>Business account</small></span></div>
        <div className="nav-label">WORKSPACE</div>
        <nav className="side-nav">
          <a href="/workforce"><span>▦</span> Overview</a>
          <a href="/workforce/inbox"><span>▤</span> Inbox</a>
          <a href="/workforce/crm"><span>◫</span> CRM & records</a>
          <a href="/workforce/automations"><span>⌘</span> Automations</a>
          <a href="/workforce/reports"><span>▥</span> Reports</a>
          <a className="active" href="/workforce/integrations"><span>◉</span> Integrations</a>
        </nav>
      </aside>
      <section className="main-panel">
        <header className="topbar"><div className="breadcrumb"><a href="/workforce">Workspace</a> <span>/</span> Integrations</div><div className="top-actions"><span className="live-status"><i/> Provider connections</span></div></header>
        <div className="page-content">
          <div className="page-heading"><div><div className="eyebrow">CHANNELS & EXTERNAL SERVICES</div><h1>Integrations</h1><p>Connect the services your AI employees use. Provider credentials are managed securely by the platform.</p></div><button className="secondary-button" onClick={() => void refresh()}>↻ Refresh</button></div>
          {error && <div className="notice compact" role="alert">{error}</div>}
          {notice && <div className="notice compact" role="status">{notice}</div>}
          {loading ? <p className="loading-line">Checking connected services…</p> : <div className="integrations-grid">
            <article className="integration-card">
              <div className="integration-card-head"><div className="integration-logo whatsapp-logo">◉</div><span className={whatsapp.length ? "integration-status connected" : "integration-status"}>{whatsapp.length ? "Connected" : "Not connected"}</span></div>
              <span className="eyebrow">CUSTOMER MESSAGING</span><h2>WhatsApp Business</h2><p>Connect a business number through Meta Embedded Signup. Assign the number to an AI employee and handle customer conversations in the shared inbox.</p>
              <div className="integration-details">{whatsapp.length ? whatsapp.map((channel) => <div key={channel.id}><b>{channel.display_name || "WhatsApp Business"}</b><small>{channel.phone_number || channel.external_account_id}</small></div>) : <small>No WhatsApp business number connected.</small>}</div>
              <a className="primary-button" href="/whatsapp">{whatsapp.length ? "Manage WhatsApp" : "Connect WhatsApp"} ↗</a>
            </article>
            <article className="integration-card">
              <div className="integration-card-head"><div className="integration-logo voice-logo">◖</div><span className={retellConfigured ? "integration-status connected" : "integration-status"}>{retellConfigured ? "Platform key ready" : "Platform key missing"}</span></div>
              <span className="eyebrow">VOICE AUTOMATION</span><h2>Retell AI</h2><p>Link a Retell voice agent and platform-owned phone number to an AI employee. Customers never enter provider API keys.</p>
              {!retellConfigured && <div className="integration-warning">The platform owner must add RETELL_API_KEY in Vercel before voice can be enabled.</div>}
              <form className="voice-link-form" onSubmit={configureVoice}>
                <label>AI employee<select value={agentId} onChange={(event) => setAgentId(event.target.value)} required><option value="">Choose employee</option>{employees.map((employee) => <option key={employee.id} value={employee.id}>{employee.name}</option>)}</select></label>
                <label>Retell agent ID<input value={retellAgentId} onChange={(event) => setRetellAgentId(event.target.value)} placeholder="agent_…" required/></label>
                <label>Caller ID phone number<input value={fromNumber} onChange={(event) => setFromNumber(event.target.value)} placeholder="+1 555 000 0000" required/></label>
                <button className="primary-button" disabled={!retellConfigured || saving || !agentId}>{saving ? "Saving…" : "Link voice agent"}</button>
              </form>
            </article>
          </div>}
          <section className="integration-platform-note"><strong>Platform-managed credentials</strong><p>Meta App credentials, AI Gateway access, voice provider keys, private file storage and scheduled job secrets are configured once by the platform owner. Workspace members only complete provider authorization where required.</p></section>
        </div>
      </section>
    </main>
  );
}
