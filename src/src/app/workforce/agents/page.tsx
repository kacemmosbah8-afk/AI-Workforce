"use client";

import { useEffect, useMemo, useState } from "react";
import WorkspaceIdentity from "@/components/workspace-identity";

type Agent = { id: string; name: string; agent_type: string; status: string; description?: string };

export default function AgentsPage() {
  const [agents, setAgents] = useState<Agent[]>([]);
  const [query, setQuery] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    fetch("/api/agents", { cache: "no-store" })
      .then(async (response) => {
        const data = await response.json();
        if (response.status === 401) { window.location.href = "/auth/sign-in"; return; }
        if (!response.ok) throw new Error(data.error || "Could not load AI employees.");
        if (active) setAgents(data.agents || []);
      })
      .catch((cause) => active && setError(cause instanceof Error ? cause.message : "Could not load AI employees."))
      .finally(() => active && setLoading(false));
    return () => { active = false; };
  }, []);

  const visible = useMemo(() => {
    const term = query.trim().toLowerCase();
    return agents.filter((agent) => !term || [agent.name, agent.agent_type, agent.status, agent.description || ""].join(" ").toLowerCase().includes(term));
  }, [agents, query]);

  return (
    <main className="app-shell">
      <aside className="sidebar">
        <a className="brand" href="/workforce"><span className="brand-mark">W</span><span>workforce<span className="brand-dot">.</span></span></a>
        <WorkspaceIdentity />
        <div className="nav-label">WORKSPACE</div>
        <nav className="side-nav">
          <a href="/workforce"><span>▦</span> Overview</a>
          <a className="active" href="/workforce/agents"><span>◈</span> AI employees</a>
          <a href="/workforce/inbox"><span>▤</span> Inbox</a>
          <a href="/workforce/calendar"><span>▦</span> Calendar</a>
          <a href="/workforce/tasks"><span>☑</span> Tasks</a>
          <a href="/workforce/live-chat"><span>▣</span> Live Chat</a>
          <a href="/workforce/handoffs"><span>↗</span> Human handoffs</a>
          <a href="/workforce/crm"><span>◫</span> CRM & records</a>
          <a href="/workforce/inventory"><span>▣</span> Inventory</a>
          <a href="/workforce/automations"><span>⌘</span> Automations</a>
          <a href="/workforce/voice"><span>◖</span> Voice calls</a>
          <a href="/workforce/reports"><span>▥</span> Reports</a>
          <a href="/workforce/integrations"><span>◉</span> Integrations</a>
        </nav>
        <div className="sidebar-bottom"><div className="nav-label">SETTINGS</div><a href="/workforce/settings" className="side-link">⚙ Settings</a></div>
      </aside>
      <section className="main-panel">
        <header className="topbar"><div className="breadcrumb"><a href="/workforce">Workspace</a> <span>/</span> AI employees</div><div className="top-actions"><span className="live-status"><i/> Team management</span></div></header>
        <div className="page-content">
          <div className="page-heading"><div><div className="eyebrow">YOUR DIGITAL TEAM</div><h1>AI employees</h1><p>Manage every employee, review its role and open its workspace.</p></div><a className="primary-button" href="/workforce/agents/new">＋ Add AI employee</a></div>
          <div className="panel-card">
            <div className="section-head"><div><h2>All employees</h2><p>{agents.length} employee{agents.length === 1 ? "" : "s"} in this workspace</p></div><input aria-label="Search AI employees" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search employees…" style={{ maxWidth: 260, width: "100%", border: "1px solid var(--line)", borderRadius: 7, padding: "10px 12px", fontSize: 11 }} /></div>
            {error && <div className="notice compact" role="alert">{error}</div>}
            {loading ? <div className="loading-line">Loading your AI employees…</div> : visible.length === 0 ? <div className="muted-empty"><span>◈</span><p>{agents.length ? "No employees match this search." : "Your team is ready for its first AI employee."}</p>{!agents.length && <a className="primary-button" href="/workforce/agents/new">Explore employee templates</a>}</div> : <div className="employee-list">{visible.map((agent) => <div className="employee-row" key={agent.id}><span className="employee-icon">{agent.name.slice(0, 1).toUpperCase()}</span><div className="employee-info"><b>{agent.name}</b><small>{agent.agent_type.replaceAll("_", " ")}</small></div><span className={"status-pill " + agent.status}>{agent.status.replaceAll("_", " ")}</span><a className="row-arrow" href={"/workforce/agents/" + encodeURIComponent(agent.id)} aria-label={"Open " + agent.name}>↗</a></div>)}</div>}
          </div>
        </div>
      </section>
    </main>
  );
}
