"use client";

import { useCallback, useEffect, useState } from "react";

type Provider = { key: string; name: string; configured: boolean; readiness: string; missing: string[]; external_requirements: string[]; note: string };
type SystemCheck = { key: string; name: string; status: string; detail: string };
type Readiness = { providers: Provider[]; system?: { checks: SystemCheck[]; checked_at: string; scope: string; ready_for_staging: boolean }; checked_at: string; secrets_exposed: false };

export default function PlatformPage() {
  const [data, setData] = useState<Readiness | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const refresh = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const response = await fetch("/api/admin/provider-status", { cache: "no-store" });
      if (response.status === 401) { window.location.assign("/auth/sign-in"); return; }
      if (response.status === 403) { setData(null); setError("This area is restricted to authorized platform operators."); return; }
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || "Could not check provider readiness.");
      setData(body);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not check provider readiness.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void refresh(); }, [refresh]);

  const credentialCount = data?.providers.filter((provider) => provider.configured).length ?? 0;\n  const systemChecks = data?.system?.checks || [];

  return (
    <main className="app-shell">
      <aside className="sidebar">
        <a className="brand" href="/workforce"><span className="brand-mark">W</span><span>workforce<span className="brand-dot">.</span></span></a>
        <div className="nav-label">PLATFORM OPERATIONS</div>
        <nav className="side-nav">
          <a className="active" href="/platform"><span>◈</span> Provider readiness</a>
          <a href="/workforce"><span>▦</span> Workspace</a>
          <a href="/workforce/integrations"><span>◉</span> Customer integrations</a>
        </nav>
      </aside>
      <section className="main-panel">
        <header className="topbar"><div className="breadcrumb"><a href="/workforce">AI Workforce</a> <span>/</span> Platform operations</div><div className="top-actions"><span className="live-status"><i/> Owner access only</span></div></header>
        <div className="page-content">
          <div className="page-heading"><div><div className="eyebrow">PLATFORM CONTROL</div><h1>Provider readiness</h1><p>Check platform-managed services before enabling them for customer workspaces.</p></div><button className="secondary-button" onClick={() => void refresh()} disabled={loading}>↻ Refresh checks</button></div>
          {error && <div className="notice compact" role="alert">{error}</div>}
          {loading && <div className="loading-line">Checking platform services…</div>}
          {data && <>
            <div className="stats-grid">
              <article className="stat-card"><span>Credentials present</span><strong>{credentialCount} / {data.providers.length}</strong><small>Presence checks only — not production verification</small></article>
              <article className="stat-card"><span>Missing credentials</span><strong>{data.providers.length - credentialCount}</strong><small>External approvals are tracked separately</small></article>
              <article className="stat-card"><span>Last checked</span><strong>{new Date(data.checked_at).toLocaleTimeString()}</strong><small>Secrets are never exposed</small></article>
            </div>
            <section className="panel-card">
              <div className="section-head"><div><h2>Core system checks</h2><p>Database schema and connectivity only. These checks do not prove worker execution or end-to-end behavior.</p></div><span className="integration-status">{data.system?.scope || "not checked"}</span></div>
              <div className="provider-readiness-grid">
                {systemChecks.map((check) => <article className="provider-readiness-card" key={check.key}>
                  <div className="provider-readiness-heading"><b>{check.name}</b><span className={"integration-status " + (["ok","present"].includes(check.status) ? "connected" : "")}>{check.status.replace(/_/g," ")}</span></div>
                  <p>{check.detail}</p>
                </article>)}
              </div>
            </section>
            <section className="panel-card">
              <div className="section-head"><div><h2>Platform services</h2><p>Credential presence and external verification are deliberately separate states.</p></div></div>
              <div className="provider-readiness-grid">
                {data.providers.map((provider) => <article className="provider-readiness-card" key={provider.key}>
                  <div className="provider-readiness-heading"><b>{provider.name}</b><span className={provider.configured ? "integration-status connected" : "integration-status"}>{provider.configured ? "Credentials present" : "Missing credentials"}</span></div>
                  <p>{provider.note}</p>
                  {!!provider.missing.length && <div className="provider-missing-list"><small>Required configuration missing</small><div>{provider.missing.map((name) => <code key={name}>{name}</code>)}</div></div>}
                  {!!provider.external_requirements?.length && <div className="provider-missing-list"><small>External verification still required</small><ul>{provider.external_requirements.map((item) => <li key={item}>{item}</li>)}</ul></div>}
                </article>)}
              </div>
            </section>
            <div className="notice compact">Never paste provider secrets into customer workspaces. Configure them only in the protected Vercel project environment. Confirm each provider with a staging transaction or call before marking it production-ready.</div>
          </>}
        </div>
      </section>
    </main>
  );
}
