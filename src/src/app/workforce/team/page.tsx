"use client";

import WorkspaceIdentity from "@/components/workspace-identity";
import { useCallback, useEffect, useMemo, useState } from "react";

type Member = { user_id: string; role: string; full_name?: string | null; email?: string | null; avatar_url?: string | null };

export default function TeamPage() {
  const [members, setMembers] = useState<Member[]>([]);
  const [workspace, setWorkspace] = useState<any>(null);
  const [query, setQuery] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const refresh = useCallback(async () => {
    setError("");
    const [memberResponse, workspaceResponse] = await Promise.all([
      fetch("/api/workspace/members", { cache: "no-store" }),
      fetch("/api/workspace", { cache: "no-store" }),
    ]);
    if ([memberResponse, workspaceResponse].some((response) => response.status === 401)) {
      window.location.assign("/auth/sign-in"); return;
    }
    const [memberData, workspaceData] = await Promise.all([memberResponse.json(), workspaceResponse.json()]);
    if (!memberResponse.ok || !workspaceResponse.ok) throw new Error(memberData.error || workspaceData.error || "Could not load workspace team.");
    setMembers(memberData.members || []);
    setWorkspace(workspaceData.workspace);
  }, []);

  useEffect(() => {
    void refresh().catch((cause) => setError(cause instanceof Error ? cause.message : "Could not load workspace team."))
      .finally(() => setLoading(false));
  }, [refresh]);

  const filtered = useMemo(() => {
    const value = query.trim().toLowerCase();
    if (!value) return members;
    return members.filter((member) => [member.full_name, member.email, member.role].some((field) => field?.toLowerCase().includes(value)));
  }, [members, query]);

  const admins = members.filter((member) => member.role === "owner" || member.role === "admin").length;

  return (
    <main className="app-shell">
      <aside className="sidebar">
        <a className="brand" href="/workforce"><span className="brand-mark">W</span><span>workforce<span className="brand-dot">.</span></span></a>
        <WorkspaceIdentity />
        <div className="nav-label">WORKSPACE</div>
        <nav className="side-nav">
          <a href="/workforce"><span>▦</span> Overview</a>
          <a href="/workforce/agents"><span>◈</span> AI employees</a>
          <a href="/workforce/inbox"><span>▤</span> Inbox</a>
          <a href="/workforce/calendar"><span>▦</span> Calendar</a>
          <a href="/workforce/tasks"><span>☑</span> Tasks</a>
          <a href="/workforce/crm"><span>◫</span> CRM & records</a>
          <a href="/workforce/automations"><span>⌘</span> Automations</a>
          <a href="/workforce/integrations"><span>◉</span> Integrations</a>
        </nav>
        <div className="sidebar-bottom"><div className="nav-label">SETTINGS</div><a className="side-link active" href="/workforce/team">♙ Team</a><a className="side-link" href="/workforce/settings">⚙ Workspace settings</a></div>
      </aside>
      <section className="main-panel">
        <header className="topbar"><div className="breadcrumb"><a href="/workforce">Workspace</a> <span>/</span> Team</div><div className="top-actions"><span className="live-status"><i/> Workspace directory</span></div></header>
        <div className="page-content">
          <div className="page-heading"><div><div className="eyebrow">PEOPLE & ACCESS</div><h1>Team</h1><p>See the people and roles currently active in {workspace?.name || "your workspace"}.</p></div><button className="secondary-button" onClick={() => void refresh()}>↻ Refresh</button></div>
          {error && <div className="notice compact" role="alert">{error}</div>}
          <div className="stats-grid">
            <article className="stat-card"><span>Active members</span><strong>{loading ? "—" : members.length}</strong><small>People with active workspace access</small></article>
            <article className="stat-card"><span>Owners & admins</span><strong>{loading ? "—" : admins}</strong><small>Members with workspace administration roles</small></article>
            <article className="stat-card"><span>Workspace plan</span><strong>{workspace?.plan_key || "—"}</strong><small>Subscription and entitlements</small></article>
          </div>
          <section className="panel-card team-directory">
            <div className="section-head"><div><h2>Workspace members</h2><p>Active members only. Role changes and invitations are not enabled in this directory yet.</p></div><input aria-label="Search team members" placeholder="Search name, email or role…" value={query} onChange={(event) => setQuery(event.target.value)} /></div>
            {loading ? <p className="loading-line">Loading team members…</p> : filtered.length === 0 ? <div className="empty-state"><h3>{members.length ? "No matching members" : "No active members found"}</h3><p>{members.length ? "Try a different search." : "Workspace members will appear here when access is granted."}</p></div> : <div className="team-member-list">
              {filtered.map((member) => <article className="team-member-row" key={member.user_id}>
                <div className="team-member-identity">
                  {member.avatar_url ? <img src={member.avatar_url} alt="" /> : <span className="team-member-avatar">{(member.full_name || member.email || "M").slice(0,1).toUpperCase()}</span>}
                  <div><b>{member.full_name || "Workspace member"}</b><small>{member.email || "Email unavailable"}</small></div>
                </div>
                <span className={"team-role-badge " + (member.role === "owner" ? "owner" : member.role === "admin" ? "admin" : "")}>{member.role}</span>
              </article>)}
            </div>}
          </section>
          <div className="notice compact">Invitations, role editing and member removal are intentionally not simulated here. They will be enabled after the invitation lifecycle and permission audit are implemented.</div>
        </div>
      </section>
    </main>
  );
}
