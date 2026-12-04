"use client";

import WorkspaceIdentity from "@/components/workspace-identity";
import { useCallback, useEffect, useMemo, useState } from "react";
import type { FormEvent } from "react";

type Member = { user_id: string; role: string; full_name?: string | null; email?: string | null; avatar_url?: string | null };
type Invitation = { id: string; email: string; role: string; expires_at: string; created_at: string; status: "pending" | "expired" };
type IssuedInvitation = { email: string; token: string; expires_at: string; url: string };

export default function TeamPage() {
  const [members, setMembers] = useState<Member[]>([]);
  const [invitations, setInvitations] = useState<Invitation[]>([]);
  const [workspace, setWorkspace] = useState<any>(null);
  const [query, setQuery] = useState("");
  const [inviteEmail, setInviteEmail] = useState("");
  const [issued, setIssued] = useState<IssuedInvitation | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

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
    if (["owner", "admin"].includes(workspaceData.workspace?.role)) {
      const invitationResponse = await fetch("/api/workspace/invitations", { cache: "no-store" });
      if (invitationResponse.status === 401) { window.location.assign("/auth/sign-in"); return; }
      const invitationData = await invitationResponse.json();
      if (!invitationResponse.ok) throw new Error(invitationData.error || "Could not load invitations.");
      setInvitations(invitationData.invitations || []);
    } else {
      setInvitations([]);
    }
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
  const canManage = ["owner", "admin"].includes(workspace?.role);

  async function createInvitation(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true); setError(""); setNotice(""); setIssued(null);
    try {
      const response = await fetch("/api/workspace/invitations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: inviteEmail }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not create invitation.");
      setIssued({ email: data.invitation.email, token: data.token, expires_at: data.invitation.expires_at, url: data.invitation_url });
      setInviteEmail("");
      setNotice(data.email_delivery === "sent" ? "Invitation email sent. You can also copy the acceptance link below." : "Invitation created. Email delivery is unavailable; share the acceptance link below.");
      await refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not create invitation.");
    } finally { setSaving(false); }
  }

  async function revokeInvitation(id: string) {
    setError(""); setNotice("");
    try {
      const response = await fetch("/api/workspace/invitations", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not revoke invitation.");
      setInvitations((current) => current.filter((invitation) => invitation.id !== id));
      setNotice("Invitation revoked.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not revoke invitation.");
    }
  }

  async function copyInvitation() {
    if (!issued) return;
    try { await navigator.clipboard.writeText(issued.url); setNotice("Invitation link copied."); }
    catch { setError("Clipboard access was blocked. Select and copy the invitation link manually."); }
  }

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
          <div className="page-heading"><div><div className="eyebrow">PEOPLE & ACCESS</div><h1>Team</h1><p>Manage people and access in {workspace?.name || "your workspace"}.</p></div><button className="secondary-button" onClick={() => void refresh()}>↻ Refresh</button></div>
          {error && <div className="notice compact" role="alert">{error}</div>}
          {notice && <div className="notice compact" role="status">{notice}</div>}
          <div className="stats-grid">
            <article className="stat-card"><span>Active members</span><strong>{loading ? "—" : members.length}</strong><small>People with active workspace access</small></article>
            <article className="stat-card"><span>Owners & admins</span><strong>{loading ? "—" : admins}</strong><small>Members with workspace administration roles</small></article>
            <article className="stat-card"><span>Workspace plan</span><strong>{workspace?.plan_key || "—"}</strong><small>Subscription and entitlements</small></article>
          </div>
          {canManage && <section className="panel-card team-directory">
            <div className="section-head"><div><h2>Invite a teammate</h2><p>Invitations grant the member role only and expire after seven days.</p></div></div>
            <form className="team-invite-form" onSubmit={createInvitation}>
              <input aria-label="Teammate email" type="email" autoComplete="email" required maxLength={320} placeholder="name@company.com" value={inviteEmail} onChange={(event) => setInviteEmail(event.target.value)} />
              <button className="primary-button" type="submit" disabled={saving || !inviteEmail.trim()}>{saving ? "Creating…" : "Create invitation"}</button>
            </form>
            {issued && <div className="invitation-issued" role="status">
              <strong>Invitation token for {issued.email}</strong>
              <p>This one-time secret is stored only as a hash. Your teammate can open the link, sign in with this email address, and accept the invitation after verifying their email.</p>
              <div className="invitation-link-row"><input aria-label="Invitation acceptance link" readOnly value={issued.url} onFocus={(event) => event.currentTarget.select()} /><button className="secondary-button" type="button" onClick={() => void copyInvitation()}>Copy link</button></div>
              <small>Expires {new Date(issued.expires_at).toLocaleString()}</small>
            </div>}
            <div className="section-head invitation-list-heading"><div><h3>Open invitations</h3><p>Pending invitations for this workspace</p></div></div>
            {invitations.length === 0 ? <div className="empty-state"><p>No open invitations.</p></div> : <div className="team-member-list">
              {invitations.map((invitation) => <article className="team-member-row" key={invitation.id}>
                <div className="team-member-identity"><span className="team-member-avatar">✉</span><div><b>{invitation.email}</b><small>{invitation.status === "expired" ? "Expired" : "Pending"} · expires {new Date(invitation.expires_at).toLocaleDateString()}</small></div></div>
                <div className="invitation-actions"><span className="team-role-badge">{invitation.role}</span><button className="secondary-button" type="button" onClick={() => void revokeInvitation(invitation.id)}>Revoke</button></div>
              </article>)}
            </div>}
          </section>}
          <section className="panel-card team-directory">
            <div className="section-head"><div><h2>Workspace members</h2><p>Active members and their current access roles.</p></div><input aria-label="Search team members" placeholder="Search name, email or role…" value={query} onChange={(event) => setQuery(event.target.value)} /></div>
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
          <div className="notice compact">Role editing and member removal remain disabled until the full authorization and offboarding lifecycle is implemented.</div>
        </div>
      </section>
    </main>
  );
}
