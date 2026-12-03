"use client";

import { useCallback, useEffect, useState } from "react";

type Provider = { key: string; name: string; configured: boolean; missing: string[]; note: string };
type Readiness = { providers: Provider[]; checked_at: string; secrets_exposed: false };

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

  const readyCount = data?.providers.filter((provider) => provider.configured).length ?? 0;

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
              <article className="stat-card"><span>Configured services</span><strong>{readyCount} / {data.providers.length}</strong><small>Environment checks only</small></article>
              <article className="stat-card"><span>Needs attention</span><strong>{data.providers.length - readyCount}</strong><small>Missing or unverified configuration</small></article>
              <article className="stat-card"><span>Last checked</span><strong>{new Date(data.checked_at).toLocaleTimeString()}</strong><small>Secrets are never exposed</small></article>
            </div>
            <section className="panel-card">
              <div className="section-head"><div><h2>Platform services</h2><p>Presence and format checks; not live provider verification.</p></div></div>
              <div className="provider-readiness-grid">
                {data.providers.map((provider) => <article className="provider-readiness-card" key={provider.key}>
                  <div className="provider-readiness-heading"><b>{provider.name}</b><span className={provider.configured ? "integration-status connected" : "integration-status"}>{provider.configured ? "Configured" : "Needs setup"}</span></div>
                  <p>{provider.note}</p>
                  {!!provider.missing.length && <div className="provider-missing-list"><small>Required configuration missing</small><div>{provider.missing.map((name) => <code key={name}>{name}</code>)}</div></div>}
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
