"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";

export default function SettingsPage() {
  const [workspace, setWorkspace] = useState<any>(null);
  const [name, setName] = useState("");
  const [timezone, setTimezone] = useState("UTC");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const refresh = useCallback(async () => {
    const response = await fetch("/api/workspace", { cache: "no-store" });
    if (response.status === 401) { window.location.href = "/auth/sign-in"; return; }
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "Could not load workspace settings.");
    setWorkspace(data.workspace);
    setName(data.workspace.name || "");
    setTimezone(data.workspace.timezone || "UTC");
  }, []);

  useEffect(() => {
    void refresh().catch((cause) => setError(cause.message || "Could not load settings."))
      .finally(() => setLoading(false));
  }, [refresh]);

  async function save(event: FormEvent) {
    event.preventDefault(); setSaving(true); setError(""); setNotice("");
    try {
      const response = await fetch("/api/workspace", {
        method: "PATCH", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, timezone }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not save settings.");
      setWorkspace((current: any) => ({ ...current, ...data.workspace }));
      setNotice("Workspace settings saved.");
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Could not save settings."); }
    finally { setSaving(false); }
  }

  return (
    <main className="app-shell">
      <aside className="sidebar">
        <a className="brand" href="/workforce"><span className="brand-mark">W</span><span>workforce<span className="brand-dot">.</span></span></a>
        <div className="workspace-switch"><span className="workspace-avatar">{(workspace?.name || "W").slice(0,1).toUpperCase()}</span><span><b>{workspace?.name || "Workspace"}</b><small>{workspace?.plan_key || "Workspace plan"}</small></span></div>
        <div className="nav-label">WORKSPACE</div>
        <nav className="side-nav">
          <a href="/workforce"><span>▦</span> Overview</a>
          <a href="/workforce/inbox"><span>▤</span> Inbox</a>
          <a href="/workforce/calendar"><span>▦</span> Calendar</a>
          <a href="/workforce/tasks"><span>☑</span> Tasks</a>
          <a href="/workforce/live-chat"><span>▣</span> Live Chat</a>
          <a href="/workforce/crm"><span>◫</span> CRM & records</a><a href="/workforce/inventory"><span>▣</span> Inventory</a>
          <a href="/workforce/automations"><span>⌘</span> Automations</a>
          <a href="/workforce/reports"><span>▥</span> Reports</a>
          <a href="/workforce/integrations"><span>◉</span> Integrations</a>
        </nav>
        <div className="sidebar-bottom"><div className="nav-label">SETTINGS</div><a className="side-link active" href="/workforce/settings">⚙ Workspace settings</a></div>
      </aside>
      <section className="main-panel">
        <header className="topbar"><div className="breadcrumb"><a href="/workforce">Workspace</a> <span>/</span> Settings</div><div className="top-actions"><span className="live-status"><i/> Workspace administration</span></div></header>
        <div className="page-content">
          <div className="page-heading"><div><div className="eyebrow">ADMINISTRATION</div><h1>Workspace settings</h1><p>Manage your business workspace and regional defaults.</p></div></div>
          {error && <div className="notice compact" role="alert">{error}</div>}
          {notice && <div className="notice compact" role="status">{notice}</div>}
          {loading ? <p className="loading-line">Loading settings…</p> : <>
            <form className="workspace-settings-card" onSubmit={save}>
              <div className="settings-card-heading"><div><span className="eyebrow">GENERAL</span><h2>Workspace profile</h2><p>These details are used across employee operations, reports and scheduling.</p></div><span className="settings-workspace-avatar">{(workspace?.name || "W").slice(0,1).toUpperCase()}</span></div>
              <label>Workspace name<input value={name} onChange={(event) => setName(event.target.value)} maxLength={100} required disabled={workspace?.role !== "owner" && workspace?.role !== "admin"}/></label>
              <label>Timezone<select value={timezone} onChange={(event) => setTimezone(event.target.value)} disabled={workspace?.role !== "owner" && workspace?.role !== "admin"}>{["UTC","Africa/Algiers","Europe/London","Europe/Paris","Asia/Riyadh","Asia/Dubai","America/New_York","America/Los_Angeles","Asia/Kolkata","Asia/Singapore"].map((zone) => <option value={zone} key={zone}>{zone}</option>)}</select><small>Used for appointments, schedules and report periods.</small></label>
              <div className="settings-meta-grid"><div><span>Workspace ID</span><code>{workspace?.id}</code></div><div><span>Workspace slug</span><code>{workspace?.slug}</code></div><div><span>Your role</span><strong>{workspace?.role}</strong></div><div><span>Current plan</span><strong>{workspace?.plan_key}</strong></div></div>
              <div className="settings-save-row">{workspace?.role === "owner" || workspace?.role === "admin" ? <button className="primary-button" disabled={saving}>{saving ? "Saving…" : "Save workspace settings"}</button> : <span className="settings-readonly">Only workspace owners and admins can edit these settings.</span>}</div>
            </form>
            <div className="settings-links-grid">\n              <a href="/workforce/team"><span>♙</span><div><b>Team members</b><small>View active workspace members and roles.</small></div><em>↗</em></a>
              <a href="/workforce/integrations"><span>◉</span><div><b>Integrations</b><small>Connect WhatsApp and voice services.</small></div><em>↗</em></a>
              <a href="/workforce/billing"><span>◇</span><div><b>Plan & billing</b><small>View plan limits, usage and subscription status.</small></div><em>↗</em></a>
              <a href="/workforce/automations"><span>⌘</span><div><b>Automation controls</b><small>Manage workflow access and execution.</small></div><em>↗</em></a>
            </div>
          </>}
        </div>
      </section>
    </main>
  );
}
