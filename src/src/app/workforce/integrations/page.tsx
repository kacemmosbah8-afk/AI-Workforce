"use client";

import WorkspaceIdentity from "@/components/workspace-identity";

import { useCallback, useEffect, useState } from "react";

export default function IntegrationsPage() {
  const [channels, setChannels] = useState<any[]>([]);
  const [retellConfigured, setRetellConfigured] = useState(false);
  const [voiceEmployees, setVoiceEmployees] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const refresh = useCallback(async () => {
    const [integrationsResponse, retellResponse] = await Promise.all([
      fetch("/api/integrations", { cache: "no-store" }),
      fetch("/api/integrations/retell", { cache: "no-store" }),
    ]);
    if ([integrationsResponse, retellResponse].some((response) => response.status === 401)) {
      window.location.href = "/auth/sign-in"; return;
    }
    const [integrations, retell] = await Promise.all([
      integrationsResponse.json(), retellResponse.json(),
    ]);
    if ([integrationsResponse, retellResponse].some((response) => !response.ok)) {
      throw new Error(integrations.error || retell.error || "Could not load integrations.");
    }
    setChannels(integrations.channels || []);
    setRetellConfigured(retell.api_key_configured === true);
    setVoiceEmployees(retell.employees || []);
  }, []);

  useEffect(() => {
    void refresh().catch((cause) => setError(cause instanceof Error ? cause.message : "Could not load integrations."))
      .finally(() => setLoading(false));
  }, [refresh]);


  const whatsapp = channels.filter((channel) => channel.channel === "whatsapp");

  return (
    <main className="app-shell">
      <aside className="sidebar">
        <a className="brand" href="/workforce"><span className="brand-mark">W</span><span>workforce<span className="brand-dot">.</span></span></a>
        <WorkspaceIdentity />
        <div className="nav-label">WORKSPACE</div>
        <nav className="side-nav">
          <a href="/workforce"><span>▦</span> Overview</a>
          <a href="/workforce/inbox"><span>▤</span> Inbox</a>
          <a href="/workforce/calendar"><span>▦</span> Calendar</a>
          <a href="/workforce/live-chat"><span>▣</span> Live Chat</a>
          <a href="/workforce/crm"><span>◫</span> CRM & records</a><a href="/workforce/inventory"><span>▣</span> Inventory</a>
          <a href="/workforce/automations"><span>⌘</span> Automations</a>
          <a href="/workforce/voice"><span>◖</span> Voice calls</a>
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
              <div className="integration-details">
                {voiceEmployees.length ? voiceEmployees.filter((employee) => employee.retell_agent_id).map((employee) => (
                  <div key={employee.id}><b>{employee.name}</b><small>{employee.retell_from_number || "Voice number assigned"} · Voice agent linked</small></div>
                )) : <small>{retellConfigured ? "The platform voice API is ready. Voice agent and phone provisioning is managed centrally; no agent IDs or API keys are required from your team." : "Voice will become available after the platform owner connects the provider. Your team will not need to configure technical credentials."}</small>}
              </div>
              <a className="secondary-button" href="/workforce/voice">View call history ↗</a>
            </article>
          </div>}
          <section className="integration-platform-note"><strong>Platform-managed credentials</strong><p>Meta App credentials, AI Gateway access, voice provider keys, private file storage and scheduled job secrets are configured once by the platform owner. Workspace members only complete provider authorization where required.</p></section>
        </div>
      </section>
    </main>
  );
}
