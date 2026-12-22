"use client";

import WorkspaceIdentity from "@/components/workspace-identity";

import { useCallback, useEffect, useState } from "react";

export default function IntegrationsPage() {
  const [channels, setChannels] = useState<any[]>([]);
  const [retellConfigured, setRetellConfigured] = useState(false);
  const [voiceEmployees, setVoiceEmployees] = useState<any[]>([]);
  const [providerStatus, setProviderStatus] = useState<any | null>(null);
  const [provisioning, setProvisioning] = useState<any | null>(null);
  const [provisionWorkspaceId, setProvisionWorkspaceId] = useState("");
  const [provisionAgentId, setProvisionAgentId] = useState("");
  const [provisionChannel, setProvisionChannel] = useState<"email" | "instagram">("email");
  const [provisionExternalId, setProvisionExternalId] = useState("");
  const [provisionDisplayName, setProvisionDisplayName] = useState("");
  const [provisionBusy, setProvisionBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const refresh = useCallback(async () => {
    const [integrationsResponse, retellResponse, providerResponse, provisioningResponse] = await Promise.all([
      fetch("/api/integrations", { cache: "no-store" }),
      fetch("/api/integrations/retell", { cache: "no-store" }),
      fetch("/api/admin/provider-status", { cache: "no-store" }),
      fetch("/api/admin/channel-provisioning", { cache: "no-store" }),
    ]);
    if ([integrationsResponse, retellResponse, providerResponse].some((response) => response.status === 401)) {
      window.location.href = "/auth/sign-in"; return;
    }
    const [integrations, retell, providerReadiness, ownerProvisioning] = await Promise.all([
      integrationsResponse.json(), retellResponse.json(),
      providerResponse.ok ? providerResponse.json() : Promise.resolve(null),
      provisioningResponse.ok ? provisioningResponse.json() : Promise.resolve(null),
    ]);
    if ([integrationsResponse, retellResponse].some((response) => !response.ok)) {
      throw new Error(integrations.error || retell.error || "Could not load integrations.");
    }
    setChannels(integrations.channels || []);
    setRetellConfigured(retell.api_key_configured === true);
    setVoiceEmployees(retell.employees || []);
    setProviderStatus(providerReadiness?.providers ? providerReadiness : null);
    setProvisioning(ownerProvisioning?.workspaces ? ownerProvisioning : null);
    if (ownerProvisioning?.workspaces?.length && !provisionWorkspaceId) {
      setProvisionWorkspaceId(ownerProvisioning.workspaces[0].id);
    }
  }, [provisionWorkspaceId]);

  useEffect(() => {
    const instagramResult = new URLSearchParams(window.location.search).get("instagram");
    const messages: Record<string, string> = {
      authorized_pending_activation: "Instagram account authorized. Messaging remains paused until webhook approval and end-to-end send/receive tests are complete.",
      setup_required: "Instagram connection is not available yet. The platform owner must finish Meta Business Login configuration.",
      admin_required: "Only this workspace owner or admin can authorize Instagram.",
      authorization_cancelled: "Instagram authorization was cancelled.",
      state_expired_or_used: "The Instagram authorization link expired or was already used. Start again.",
      token_exchange_failed: "Instagram could not complete authorization. Check account permissions and try again.",
    };
    if (instagramResult && messages[instagramResult]) setNotice(messages[instagramResult]);
  }, []);

  useEffect(() => {
    void refresh().catch((cause) => setError(cause instanceof Error ? cause.message : "Could not load integrations."))
      .finally(() => setLoading(false));
  }, [refresh]);


  const provisionWorkspaceAgents = (provisioning?.agents || []).filter((agent: any) =>
    agent.workspace_id === provisionWorkspaceId && agent.current_version_id && agent.status !== "archived"
  );
  const whatsapp = channels.filter((channel) => channel.channel === "whatsapp");
  const instagram = channels.filter((channel) => channel.channel === "instagram");
  const email = channels.filter((channel) => channel.channel === "email");
  const instagramConnected = instagram.some((channel) => channel.status === "connected");
  const instagramPending = instagram.some((channel) => channel.status === "pending");
  const emailConnected = email.some((channel) => channel.status === "connected");
  const emailPending = email.some((channel) => channel.status === "pending");

  const submitProvisioning = async () => {
    setProvisionBusy(true);
    setError("");
    setNotice("");
    try {
      const response = await fetch("/api/admin/channel-provisioning", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          workspace_id: provisionWorkspaceId,
          agent_id: provisionAgentId,
          channel: provisionChannel,
          external_account_id: provisionChannel === "email" ? provisionExternalId : "",
          display_name: provisionDisplayName,
        }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Could not provision this channel.");
      setNotice(result.authorization_required
        ? "Account reserved. Meta authorization is still required before Instagram can receive or send messages."
        : "Email channel provisioned and assigned to the selected AI employee.");
      setProvisionExternalId("");
      setProvisionDisplayName("");
      await refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not provision this channel.");
    } finally {
      setProvisionBusy(false);
    }
  };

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
          <a href="/workforce/tasks"><span>☑</span> Tasks</a>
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
              <div className="integration-card-head"><div className="integration-logo">◎</div><span className={instagramConnected ? "integration-status connected" : "integration-status"}>{instagramConnected ? "Connected" : instagram.some((channel) => channel.authorization_state === "oauth_authorized_pending_activation") ? "Authorized · activation pending" : instagramPending ? "Authorization pending" : "Platform setup required"}</span></div>
              <span className="eyebrow">SOCIAL MESSAGING</span><h2>Instagram</h2><p>Receive Instagram professional-account messages in the shared Inbox. AI employees can prepare replies, while your team can take over conversations with the same handoff controls.</p>
              <div className="integration-details">{instagram.length ? instagram.map((channel) => <div key={channel.id}><b>{channel.display_name || "Instagram account"}</b><small>{channel.status === "connected" ? "Connected" : channel.authorization_state === "oauth_authorized_pending_activation" ? "Authorized · activation pending" : "Awaiting account-owner authorization"}</small>{channel.status === "pending" && channel.authorization_state !== "oauth_authorized_pending_activation" && <a className="primary-button" href={`/api/integrations/instagram/connect?accountId=${encodeURIComponent(channel.id)}`}>Connect Instagram ↗</a>}</div>) : <small>Requires a platform-managed Meta app with Instagram messaging permissions, a connected professional account and webhook subscription.</small>}</div>
              <a className="secondary-button" href="/workforce/inbox">Open shared Inbox ↗</a>
            </article>
            <article className="integration-card">
              <div className="integration-card-head"><div className="integration-logo">✉</div><span className={emailConnected ? "integration-status connected" : "integration-status"}>{emailConnected ? "Connected" : emailPending ? "Setup pending" : "Platform setup required"}</span></div>
              <span className="eyebrow">CUSTOMER EMAIL</span><h2>Email</h2><p>Bring inbound customer email into the same conversation timeline and let AI employees draft replies. Outbound delivery uses the platform-managed verified sender domain.</p>
              <div className="integration-details">{email.length ? email.map((channel) => <div key={channel.id}><b>{channel.display_name || channel.external_account_id}</b><small>{channel.external_account_id} · {channel.status === "connected" ? "Connected" : "Pending setup"}</small></div>) : <small>Requires a verified Resend sending domain, inbound receiving domain, webhook secret and a platform-provisioned workspace address.</small>}</div>
              <a className="secondary-button" href="/workforce/inbox">Open shared Inbox ↗</a>
            </article>
            <article className="integration-card">
              <div className="integration-card-head"><div className="integration-logo voice-logo">◖</div><span className={retellConfigured ? "integration-status connected" : "integration-status"}>{retellConfigured ? "Platform key present" : "Platform key missing"}</span></div>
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
          {providerStatus?.system && <section className="provider-readiness-panel">
            <div className="section-head"><div><div className="eyebrow">LIVE PLATFORM DIAGNOSTICS</div><h2>Core system checks</h2><p>Owner-only checks for database connectivity, required schema objects and worker authentication setup.</p></div><span className={providerStatus.system.ready_for_staging ? "integration-status connected" : "integration-status"}>{providerStatus.system.ready_for_staging ? "Core checks passed" : "Action required"}</span></div>
            <div className="provider-readiness-grid">
              {providerStatus.system.checks.map((check: any) => <article className="provider-readiness-card" key={check.key}>
                <div className="provider-readiness-heading"><b>{check.name}</b><span className={["ok", "present"].includes(check.status) ? "integration-status connected" : "integration-status"}>{check.status.replaceAll("_", " ")}</span></div>
                <p>{check.detail}</p>
              </article>)}
            </div>
            <p className="provider-readiness-footnote">These checks confirm database reachability and schema-object presence only. They do not execute queue jobs, verify a scheduler, validate provider credentials, or prove end-to-end customer workflows. A passed schema check is not production approval.</p>
          </section>}
          {providerStatus && <section className="provider-readiness-panel">
            <div className="section-head"><div><div className="eyebrow">OWNER CONSOLE</div><h2>Platform provider readiness</h2><p>Environment readiness only. Secret values are never returned to the browser.</p></div><span className="provider-check-time">Checked {new Date(providerStatus.checked_at).toLocaleTimeString()}</span></div>
            <div className="provider-readiness-grid">
              {providerStatus.providers.map((provider: any) => <article className="provider-readiness-card" key={provider.key}>
                <div className="provider-readiness-heading"><b>{provider.name}</b><span className={provider.configured ? "integration-status connected" : "integration-status"}>{provider.configured ? "Credentials present" : "Needs setup"}</span></div>
                <p>{provider.note}</p>
                {!!provider.external_requirements?.length && <div className="provider-missing-list">
                  <small>External verification before production</small>
                  <ul>{provider.external_requirements.map((requirement: string) => <li key={requirement}>{requirement}</li>)}</ul>
                </div>}
                {!!provider.missing.length && <div className="provider-missing-list"><small>Missing environment variables</small><div>{provider.missing.map((name: string) => <code key={name}>{name}</code>)}</div></div>}
              </article>)}
            </div>
            <p className="provider-readiness-footnote">This check confirms that required environment variables exist. It does not prove provider approval, valid credentials, available credits, webhook delivery or successful live calls. Verify each integration in staging before enabling it for customers.</p>
          </section>}
          {providerStatus && !provisioning && providerStatus.providers?.some((provider: any) => provider.key === "platform_admin_database" && !provider.configured) && <div className="integration-warning">Platform channel provisioning is locked until the restricted server-only AIW_PLATFORM_DATABASE_URL connection is configured. Do not use the main database-owner URL.</div>}
          {providerStatus && provisioning && <section className="provider-readiness-panel">
            <div className="section-head"><div><div className="eyebrow">PLATFORM OWNER</div><h2>Provision a customer channel</h2><p>Assign a platform-managed email address or reserve an Instagram connection for the workspace owner to authorize. Provider credentials are never entered here.</p></div></div>
            <div className="provider-readiness-grid">
              <label className="provider-readiness-card">Workspace
                <select value={provisionWorkspaceId} onChange={(event) => { setProvisionWorkspaceId(event.target.value); setProvisionAgentId(""); }}>
                  <option value="">Choose workspace</option>
                  {provisioning.workspaces.map((workspace: any) => <option key={workspace.id} value={workspace.id}>{workspace.name} · {workspace.slug}</option>)}
                </select>
              </label>
              <label className="provider-readiness-card">AI employee
                <select value={provisionAgentId} onChange={(event) => setProvisionAgentId(event.target.value)}>
                  <option value="">Choose saved AI employee</option>
                  {provisionWorkspaceAgents.map((agent: any) => <option key={agent.id} value={agent.id}>{agent.name}</option>)}
                </select>
              </label>
              <label className="provider-readiness-card">Channel
                <select value={provisionChannel} onChange={(event) => { setProvisionChannel(event.target.value as "email" | "instagram"); setProvisionExternalId(""); setProvisionDisplayName(""); }}>
                  <option value="email">Email</option>
                  <option value="instagram">Instagram (pending authorization)</option>
                </select>
              </label>
              {provisionChannel === "email" ? <label className="provider-readiness-card">Workspace email address
                <input value={provisionExternalId} onChange={(event) => setProvisionExternalId(event.target.value)} placeholder="support@your-verified-domain.com" />
              </label> : <div className="provider-readiness-card">Instagram account
                <p>The customer’s workspace owner connects the professional account through a secure Meta approval screen. No account ID or password is entered here.</p>
              </div>}
              <label className="provider-readiness-card">Display name (optional)
                <input value={provisionDisplayName} onChange={(event) => setProvisionDisplayName(event.target.value)} placeholder={provisionChannel === "email" ? "Customer support" : "Instagram business"} />
              </label>
            </div>
            {provisionChannel === "email" && provisioning.channels?.email?.missing?.length > 0 && <div className="integration-warning">Email provisioning is blocked until the platform owner configures: {provisioning.channels.email.missing.join(", ")}.</div>}
            {provisionChannel === "instagram" && <div className="integration-warning">This reserves the account only. The workspace owner must approve access; it stays paused until webhook approval and real inbound/outbound tests pass.</div>}
            <button className="primary-button" disabled={provisionBusy || !provisionWorkspaceId || !provisionAgentId || (provisionChannel === "email" && (!provisionExternalId.trim() || !provisioning.channels?.email?.configured))} onClick={() => void submitProvisioning()}>{provisionBusy ? "Provisioning…" : "Provision channel"}</button>
          </section>}
          <section className="integration-platform-note"><strong>Platform-managed credentials</strong><p>Meta App credentials, AI Gateway access, voice provider keys, private file storage and scheduled job secrets are configured once by the platform owner. Workspace members only complete provider authorization where required.</p></section>
        </div>
      </section>
    </main>
  );
}
