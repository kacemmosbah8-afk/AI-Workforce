"use client";

import WorkspaceIdentity from "@/components/workspace-identity";
import { useCallback, useEffect, useMemo, useState } from "react";

type Handoff = {
  id: string;
  conversation_id: string;
  reason?: string | null;
  status: "open" | "accepted" | "resolved" | "cancelled";
  assigned_user_id?: string | null;
  assigned_user_name?: string | null;
  contact_name?: string | null;
  phone?: string | null;
  agent_name?: string | null;
  created_at: string;
  resolved_at?: string | null;
};
type Member = { user_id: string; role: string; full_name?: string | null; email: string };

function elapsed(value: string) {
  const minutes = Math.max(0, Math.floor((Date.now() - new Date(value).getTime()) / 60000));
  if (minutes < 60) return minutes + "m";
  if (minutes < 1440) return Math.floor(minutes / 60) + "h " + (minutes % 60) + "m";
  return Math.floor(minutes / 1440) + "d " + Math.floor((minutes % 1440) / 60) + "h";
}

export default function HandoffsPage() {
  const [items, setItems] = useState<Handoff[]>([]);
  const [members, setMembers] = useState<Member[]>([]);
  const [filter, setFilter] = useState<"active" | "all" | "resolved">("active");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const refresh = useCallback(async () => {
    const [handoffResponse, memberResponse] = await Promise.all([
      fetch("/api/handoffs", { cache: "no-store" }),
      fetch("/api/workspace/members", { cache: "no-store" }),
    ]);
    const [handoffData, memberData] = await Promise.all([handoffResponse.json(), memberResponse.json()]);
    if (!handoffResponse.ok) throw new Error(handoffData.error || "Could not load the handoff queue.");
    if (!memberResponse.ok) throw new Error(memberData.error || "Could not load the team.");
    setItems(handoffData.handoffs || []);
    setMembers(memberData.members || []);
  }, []);

  useEffect(() => {
    let active = true;
    void refresh().catch((cause) => { if (active) setError(cause.message || "Could not load the queue."); })
      .finally(() => { if (active) setLoading(false); });
    const timer = window.setInterval(() => { void refresh().catch(() => undefined); }, 15000);
    return () => { active = false; window.clearInterval(timer); };
  }, [refresh]);

  const visible = useMemo(() => items.filter((item) => {
    if (filter === "active") return item.status === "open" || item.status === "accepted";
    if (filter === "resolved") return item.status === "resolved" || item.status === "cancelled";
    return true;
  }), [items, filter]);

  async function update(id: string, changes: Record<string, unknown>, success: string) {
    setBusy(id); setError(""); setNotice("");
    try {
      const response = await fetch("/api/handoffs/" + encodeURIComponent(id), {
        method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(changes),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not update this handoff.");
      setNotice(success);
      await refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not update this handoff.");
    } finally { setBusy(null); }
  }

  const activeCount = items.filter((item) => item.status === "open" || item.status === "accepted").length;
  const unassignedCount = items.filter((item) => (item.status === "open" || item.status === "accepted") && !item.assigned_user_id).length;

  return (
    <main className="app-shell">
      <aside className="sidebar">
        <a className="brand" href="/workforce"><span className="brand-mark">W</span><span>workforce<span className="brand-dot">.</span></span></a>
        <WorkspaceIdentity />
        <div className="nav-label">WORKSPACE</div>
        <nav className="side-nav">
          <a href="/workforce"><span>▦</span> Overview</a>
          <a href="/workforce/inbox"><span>▤</span> Team inbox</a>
          <a href="/workforce/live-chat"><span>▣</span> Live Chat</a>
          <a href="/workforce/calendar"><span>▦</span> Calendar</a>
          <a href="/workforce/tasks"><span>☑</span> Tasks</a>
          <a className="active" href="/workforce/handoffs"><span>↗</span> Human handoffs</a>
          <a href="/workforce#employees"><span>◈</span> AI employees</a>
          <a href="/workforce/crm"><span>◫</span> CRM & records</a>
          <a href="/workforce/inventory"><span>▣</span> Inventory</a>
          <a href="/workforce/reports"><span>▥</span> Reports</a>
          <a href="/whatsapp"><span>◉</span> Channels</a>
        </nav>
      </aside>
      <section className="main-panel">
        <header className="topbar"><div className="breadcrumb"><a href="/workforce">Workspace</a> <span>/</span> Human handoffs</div><div className="top-actions"><span className="live-status"><i/> Team operations</span></div></header>
        <div className="page-content handoff-page">
          <div className="page-heading"><div><div className="eyebrow">HUMAN OPERATIONS</div><h1>Human handoffs</h1><p>Track conversations escalated by AI employees and keep ownership clear.</p></div><button className="secondary-button" onClick={() => void refresh()}>↻ Refresh</button></div>
          {error && <div className="notice compact" role="alert">{error}</div>}
          {notice && <div className="notice compact" role="status">{notice}</div>}
          <div className="handoff-metrics">
            <div><span>Active handoffs</span><strong>{activeCount}</strong><small>Waiting for your team</small></div>
            <div><span>Unassigned</span><strong>{unassignedCount}</strong><small>Need an owner</small></div>
            <div><span>Team members</span><strong>{members.length}</strong><small>Active workspace members</small></div>
          </div>
          <section className="handoff-panel">
            <div className="handoff-toolbar"><div><h2>Escalation queue</h2><p>New customer requests that need a human response.</p></div><div className="handoff-tabs">
              <button className={filter === "active" ? "active" : ""} onClick={() => setFilter("active")}>Active</button>
              <button className={filter === "all" ? "active" : ""} onClick={() => setFilter("all")}>All</button>
              <button className={filter === "resolved" ? "active" : ""} onClick={() => setFilter("resolved")}>Resolved</button>
            </div></div>
            {loading ? <div className="handoff-empty">Loading the human queue…</div> : visible.length === 0 ? <div className="handoff-empty"><span>✓</span><strong>{filter === "active" ? "No active handoffs" : "No handoffs in this view"}</strong><p>When an AI employee escalates a customer, the request will appear here.</p></div> :
              <div className="handoff-list">{visible.map((item) => <article className="handoff-card" key={item.id}>
                <div className="handoff-card-main"><div className="handoff-avatar">{(item.contact_name || item.phone || "C").slice(0,1).toUpperCase()}</div><div className="handoff-customer"><strong>{item.contact_name || item.phone || "Customer"}</strong><span>{item.phone || "No phone number"} · {item.agent_name || "AI employee"}</span><p>{item.reason || "Customer needs human assistance"}</p></div></div>
                <div className="handoff-card-meta"><span className={"handoff-pill " + item.status}>{item.status === "accepted" ? "In progress" : item.status}</span><small>{item.status === "resolved" ? "Resolved" : "Waiting"} · {elapsed(item.created_at)}</small><select aria-label={"Assign " + (item.contact_name || "conversation")} value={item.assigned_user_id || ""} disabled={busy === item.id || item.status === "resolved" || item.status === "cancelled"} onChange={(event) => void update(item.id, { assigned_user_id: event.target.value || null }, "Handoff assignment updated.")}><option value="">Unassigned</option>{members.map((member) => <option key={member.user_id} value={member.user_id}>{member.full_name || member.email}</option>)}</select></div>
                <div className="handoff-card-actions">{item.status === "open" && <button className="secondary-button" disabled={busy === item.id} onClick={() => void update(item.id, { status: "accepted" }, "Handoff accepted.")}>Accept</button>}{(item.status === "open" || item.status === "accepted") && <button className="primary-button" disabled={busy === item.id} onClick={() => void update(item.id, { status: "resolved" }, "Handoff resolved.")}>Resolve</button>}</div>
              </article>)}</div>}
          </section>
        </div>
      </section>
    </main>
  );
}
