"use client";

import { useEffect, useMemo, useState } from "react";
import WorkspaceIdentity from "@/components/workspace-identity";

type Agent = { id: string; name: string; agent_type: string; status: string; description?: string };

export default function AgentsPage() {
  const [agents, setAgents] = useState<Agent[]>([]);
  const [query, setQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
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
    return agents.filter((agent) => (statusFilter === "all" || agent.status === statusFilter) && (!term || [agent.name, agent.agent_type, agent.status, agent.description || ""].join(" ").toLowerCase().includes(term)));
  }, [agents, query, statusFilter]);

  return (
    <main className="app-shell employee-workspace">
      <aside className="sidebar">
        <a className="brand" href="/workforce"><span className="brand-mark">W</span><span>workforce<span className="brand-dot">.</span></span></a>
        <WorkspaceIdentity />
        <div className="nav-label">WORKSPACE</div>
        <nav className="side-nav">
          <a href="/workforce"><span>▦</span> Overview</a>
          <a className="active" aria-current="page" href="/workforce/agents"><span>◈</span> AI employees</a>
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
          <div className="page-heading directory-heading"><div><div className="eyebrow">YOUR DIGITAL TEAM</div><h1>AI employees</h1><p>Manage every employee, review its role and open its workspace.</p></div><a className="primary-button" href="/workforce/agents/new">＋ Add AI employee</a></div>
          <section className="panel-card employee-directory">
            <div className="section-head directory-head"><div><h2>Employee directory</h2><p>{agents.length} employee{agents.length === 1 ? "" : "s"} in this workspace</p></div>
              <div className="directory-controls"><select aria-label="Filter employees by status" value={statusFilter} onChange={event => setStatusFilter(event.target.value)}><option value="all">All statuses</option>{Array.from(new Set(agents.map(agent => agent.status))).sort().map(status => <option key={status} value={status}>{status.replaceAll("_", " ")}</option>)}</select><input className="directory-search" aria-label="Search AI employees" value={query} onChange={(event) => setQuery(event.target.value)} type="search" placeholder="Search employees…" />{(query || statusFilter !== "all") && <button type="button" className="directory-reset" onClick={() => { setQuery(""); setStatusFilter("all"); }}>Clear filters</button>}</div>
            </div>
            {!loading && !error && (query || statusFilter !== "all") && <p className="directory-result-count" role="status">Showing {visible.length} of {agents.length} employees</p>}
            {error && <div className="notice compact" role="alert">{error}</div>}
            {loading ? <div className="loading-line" role="status">Loading your AI employees…</div> : error ? null : visible.length === 0 ?
              <div className="directory-empty"><div className="directory-empty-icon" aria-hidden="true">◇</div><h3>{agents.length ? "No matching employees" : "Build your AI team"}</h3><p>{agents.length ? "Try a different search term or status filter." : "Create an employee from a template to get started."}</p>{!agents.length && <a className="primary-button" href="/workforce/agents/new">Explore templates</a>}</div> :
              <div className="directory-grid">{visible.map((agent) => <article className="directory-card" key={agent.id}>
                <div className="directory-card-top"><span className="employee-icon">{agent.name.slice(0, 1).toUpperCase()}</span><span className={"status-pill " + agent.status}>{agent.status.replaceAll("_", " ")}</span></div>
                <h3>{agent.name}</h3><p className="directory-role">{agent.agent_type.replaceAll("_", " ")}</p>
                {agent.description && <p className="directory-description">{agent.description}</p>}
                <a className="directory-open" href={"/workforce/agents/" + encodeURIComponent(agent.id)}>Open employee <span aria-hidden="true">↗</span></a>
              </article>)}</div>}
          </section>
        </div>
      </section>
    </main>
  );
}
