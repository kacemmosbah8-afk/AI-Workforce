"use client";

import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";

type Appointment = {
  id: string;
  customer_name: string;
  customer_phone: string | null;
  customer_email: string | null;
  service_name: string;
  starts_at: string;
  ends_at: string;
  timezone: string;
  status: string;
  notes: string | null;
};

const dayMs = 24 * 60 * 60 * 1000;
function monday(date: Date) {
  const result = new Date(date);
  result.setHours(0,0,0,0);
  result.setDate(result.getDate() - ((result.getDay() + 6) % 7));
  return result;
}
function dateInput(date: Date) {
  return [date.getFullYear(), String(date.getMonth()+1).padStart(2,"0"), String(date.getDate()).padStart(2,"0")].join("-");
}

export default function CalendarPage() {
  const [week, setWeek] = useState(() => monday(new Date()));
  const [appointments, setAppointments] = useState<Appointment[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [showForm, setShowForm] = useState(false);
  const [canManageFeed, setCanManageFeed] = useState(false);
  const [feedConfigured, setFeedConfigured] = useState(false);
  const [feedUrl, setFeedUrl] = useState("");
  const [feedCreatedAt, setFeedCreatedAt] = useState<string | null>(null);
  const [feedBusy, setFeedBusy] = useState(false);
  const [form, setForm] = useState({
    customer_name: "", customer_phone: "", customer_email: "", service_name: "",
    date: dateInput(new Date()), start: "09:00", end: "09:30",
    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC", notes: "",
  });

  const weekEnd = useMemo(() => new Date(week.getTime() + 7 * dayMs), [week]);
  const refresh = useCallback(async () => {
    const query = new URLSearchParams({ from: week.toISOString(), to: weekEnd.toISOString() });
    const [response, feedResponse] = await Promise.all([
      fetch("/api/appointments?" + query.toString(), { cache: "no-store" }),
      fetch("/api/calendar/feed-token", { cache: "no-store" }),
    ]);
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "Could not load appointments.");
    setAppointments(data.appointments || []);
    if (feedResponse.status === 401) { window.location.href = "/auth/sign-in"; return; }
    if (feedResponse.status === 403) { setCanManageFeed(false); setFeedConfigured(false); }
    else if (feedResponse.ok) {
      const feed = await feedResponse.json();
      setCanManageFeed(true); setFeedConfigured(feed.configured === true); setFeedCreatedAt(feed.created_at || null);
    }
  }, [week, weekEnd]);

  useEffect(() => {
    setLoading(true);
    void refresh().catch((cause) => setError(cause instanceof Error ? cause.message : "Could not load appointments."))
      .finally(() => setLoading(false));
  }, [refresh]);

  const days = useMemo(() => Array.from({ length: 7 }, (_, index) => new Date(week.getTime() + index * dayMs)), [week]);
  const grouped = useMemo(() => {
    const result = new Map<string, Appointment[]>();
    for (const appointment of appointments) {
      const key = dateInput(new Date(appointment.starts_at));
      result.set(key, [...(result.get(key) || []), appointment]);
    }
    return result;
  }, [appointments]);
  const pending = appointments.filter((item) => item.status === "pending").length;
  const confirmed = appointments.filter((item) => item.status === "confirmed").length;

  async function createAppointment(event: FormEvent) {
    event.preventDefault(); setSaving(true); setError(""); setNotice("");
    const starts = new Date(form.date + "T" + form.start + ":00");
    const ends = new Date(form.date + "T" + form.end + ":00");
    if (!Number.isFinite(starts.getTime()) || !Number.isFinite(ends.getTime()) || ends <= starts) {
      setError("End time must be after the start time."); setSaving(false); return;
    }
    try {
      const response = await fetch("/api/appointments", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          customer_name: form.customer_name, customer_phone: form.customer_phone,
          customer_email: form.customer_email, service_name: form.service_name,
          starts_at: starts.toISOString(), ends_at: ends.toISOString(),
          timezone: form.timezone, notes: form.notes,
        }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not create appointment.");
      setNotice("Appointment booked successfully.");
      setShowForm(false);
      setForm((current) => ({ ...current, customer_name: "", customer_phone: "", customer_email: "", service_name: "", notes: "" }));
      await refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not create appointment.");
    } finally { setSaving(false); }
  }

  async function createFeed() {
    setFeedBusy(true); setError(""); setNotice("");
    try {
      const response = await fetch("/api/calendar/feed-token", { method: "POST" });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not create calendar subscription.");
      setFeedUrl(data.feed_url); setFeedConfigured(true); setFeedCreatedAt(data.created_at || new Date().toISOString());
      setNotice("Calendar subscription created. Copy the private URL into Google Calendar, Outlook or Apple Calendar.");
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Could not create calendar subscription."); }
    finally { setFeedBusy(false); }
  }

  async function revokeFeed() {
    if (!window.confirm("Revoke the calendar subscription URL? External calendars will stop receiving updates.")) return;
    setFeedBusy(true); setError(""); setNotice("");
    try {
      const response = await fetch("/api/calendar/feed-token", { method: "DELETE" });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not revoke calendar subscription.");
      setFeedUrl(""); setFeedConfigured(false); setFeedCreatedAt(null); setNotice("Calendar subscription revoked.");
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Could not revoke calendar subscription."); }
    finally { setFeedBusy(false); }
  }

  async function copyFeedUrl() {
    if (!feedUrl) return;
    try { await navigator.clipboard.writeText(feedUrl); setNotice("Calendar URL copied."); }
    catch { setError("Copy is unavailable in this browser. Select and copy the URL manually."); }
  }

  async function changeStatus(appointment: Appointment, status: string) {
    setError(""); setNotice("");
    const response = await fetch("/api/appointments/" + encodeURIComponent(appointment.id), {
      method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ status }),
    });
    const data = await response.json();
    if (!response.ok) { setError(data.error || "Could not update appointment."); return; }
    setAppointments((current) => current.map((item) => item.id === appointment.id ? data.appointment : item));
    setNotice("Appointment status updated.");
  }

  return (
    <main className="app-shell">
      <aside className="sidebar">
        <a className="brand" href="/workforce"><span className="brand-mark">W</span><span>workforce<span className="brand-dot">.</span></span></a>
        <div className="workspace-switch"><span className="workspace-avatar">W</span><span><b>Workspace</b><small>Operations</small></span><span className="chevron">⌄</span></div>
        <div className="nav-label">WORKSPACE</div>
        <nav className="side-nav">
          <a href="/workforce"><span>▦</span> Overview</a>
          <a href="/workforce#employees"><span>◈</span> AI employees</a>
          <a href="/workforce/inbox"><span>▤</span> Inbox</a>
          <a href="/workforce/live-chat"><span>▣</span> Live Chat</a>
          <a className="active" href="/workforce/calendar"><span>▦</span> Calendar</a>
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
        <header className="topbar"><div className="breadcrumb">Workspace <span>/</span> Calendar</div><div className="top-actions"><span className="live-status"><i/> Scheduling</span></div></header>
        <div className="page-content calendar-page">
          <div className="page-heading"><div><div className="eyebrow">BUSINESS OPERATIONS</div><h1>Calendar</h1><p>Schedule customer appointments and manage confirmations, cancellations and no-shows.</p></div><button className="primary-button" onClick={() => { setForm((current) => ({ ...current, date: dateInput(new Date()) })); setShowForm((value) => !value); }}>{showForm ? "Close form" : "＋ New appointment"}</button></div>
          {error && <div className="notice" role="alert">{error}</div>}
          {notice && <div className="inventory-notice" role="status">{notice}</div>}
          <div className="metric-grid calendar-metrics">
            <article className="metric-card"><div className="metric-top"><span>This week</span><span className="metric-icon">▦</span></div><strong>{loading ? "—" : appointments.length}</strong><small>Appointments scheduled</small></article>
            <article className="metric-card"><div className="metric-top"><span>Confirmed</span><span className="metric-icon">✓</span></div><strong>{loading ? "—" : confirmed}</strong><small>Ready to attend</small></article>
            <article className="metric-card"><div className="metric-top"><span>Awaiting confirmation</span><span className="metric-icon">◷</span></div><strong>{loading ? "—" : pending}</strong><small>Pending appointments</small></article>
          </div>
          {showForm && <section className="panel-card calendar-form-card"><div className="section-head"><div><h2>Book an appointment</h2><p>Conflicts are checked atomically before the booking is saved.</p></div></div>
            <form className="calendar-form" onSubmit={createAppointment}>
              <label>Customer name<input value={form.customer_name} onChange={(event) => setForm((current) => ({ ...current, customer_name: event.target.value }))} maxLength={120} required/></label>
              <label>Service<input value={form.service_name} onChange={(event) => setForm((current) => ({ ...current, service_name: event.target.value }))} maxLength={160} required placeholder="Consultation, fitting, service…"/></label>
              <label>Phone (optional)<input value={form.customer_phone} onChange={(event) => setForm((current) => ({ ...current, customer_phone: event.target.value }))} maxLength={24} placeholder="+213…"/></label>
              <label>Email (optional)<input type="email" value={form.customer_email} onChange={(event) => setForm((current) => ({ ...current, customer_email: event.target.value }))} maxLength={254}/></label>
              <label>Date<input type="date" value={form.date} onChange={(event) => setForm((current) => ({ ...current, date: event.target.value }))} required/></label>
              <label>Start time<input type="time" value={form.start} onChange={(event) => setForm((current) => ({ ...current, start: event.target.value }))} required/></label>
              <label>End time<input type="time" value={form.end} onChange={(event) => setForm((current) => ({ ...current, end: event.target.value }))} required/></label>
              <label>Timezone<input value={form.timezone} onChange={(event) => setForm((current) => ({ ...current, timezone: event.target.value }))} maxLength={80} required/></label>
              <label className="calendar-notes">Notes<textarea value={form.notes} onChange={(event) => setForm((current) => ({ ...current, notes: event.target.value }))} maxLength={4000} rows={2}/></label>
              <div className="calendar-form-actions"><button className="primary-button" disabled={saving}>{saving ? "Booking…" : "Book appointment"}</button><button type="button" className="secondary-button" onClick={() => setShowForm(false)}>Cancel</button></div>
            </form>
          </section>}
          {canManageFeed && <section className="panel-card calendar-feed-card"><div className="section-head"><div><h2>Subscribe in your calendar app</h2><p>Read-only ICS feed for Google Calendar, Outlook and Apple Calendar. Updates sync automatically when the calendar app refreshes.</p></div><span className={feedConfigured ? "inventory-status healthy" : "inventory-status untracked"}>{feedConfigured ? "Active" : "Not connected"}</span></div>
            {feedUrl ? <div className="calendar-feed-url"><input aria-label="Private calendar feed URL" readOnly value={feedUrl}/><button type="button" className="secondary-button" onClick={() => void copyFeedUrl()}>Copy URL</button></div> : feedConfigured ? <p className="calendar-feed-warning">A private subscription is active, but its URL is only shown when first generated. Regenerate to create a new URL and revoke the previous one.</p> : <p className="calendar-feed-warning">Create a private URL to subscribe to this workspace's appointments. Anyone with the URL can view appointment names and times.</p>}
            <div className="calendar-feed-actions"><button type="button" className="secondary-button" disabled={feedBusy} onClick={() => void createFeed()}>{feedBusy ? "Working…" : feedConfigured ? "Regenerate private URL" : "Create subscription URL"}</button>{feedConfigured && <button type="button" className="text-link danger-link" disabled={feedBusy} onClick={() => void revokeFeed()}>Revoke URL</button>}{feedCreatedAt && <small>Created {new Date(feedCreatedAt).toLocaleString()}</small>}</div>
          </section>}
          <section className="panel-card calendar-board">
            <div className="section-head calendar-toolbar"><div><h2>Weekly schedule</h2><p>{week.toLocaleDateString(undefined,{month:"short",day:"numeric"})} – {new Date(weekEnd.getTime()-dayMs).toLocaleDateString(undefined,{month:"short",day:"numeric",year:"numeric"})}</p></div><div className="calendar-controls"><button type="button" className="secondary-button" onClick={() => setWeek(monday(new Date()))}>Today</button><button type="button" className="secondary-button" onClick={() => setWeek((current) => new Date(current.getTime()-7*dayMs))}>←</button><button type="button" className="secondary-button" onClick={() => setWeek((current) => new Date(current.getTime()+7*dayMs))}>→</button></div></div>
            {loading ? <div className="muted-empty">Loading schedule…</div> : <div className="calendar-week-grid">
              {days.map((day) => {
                const key = dateInput(day);
                const items = (grouped.get(key) || []).sort((a,b) => a.starts_at.localeCompare(b.starts_at));
                return <section className={"calendar-day " + (key === dateInput(new Date()) ? "is-today" : "")} key={key}>
                  <div className="calendar-day-heading"><span>{day.toLocaleDateString(undefined,{weekday:"short"})}</span><b>{day.getDate()}</b></div>
                  <div className="calendar-day-items">
                    {items.length === 0 ? <small className="calendar-empty">No appointments</small> : items.map((item) => <article className="calendar-event" key={item.id}>
                      <strong>{item.customer_name}</strong><span>{item.service_name}</span><time>{new Date(item.starts_at).toLocaleTimeString(undefined,{hour:"2-digit",minute:"2-digit"})} – {new Date(item.ends_at).toLocaleTimeString(undefined,{hour:"2-digit",minute:"2-digit"})}</time>
                      <select aria-label={"Status for " + item.customer_name} value={item.status} onChange={(event) => void changeStatus(item,event.target.value)}><option value="pending">Pending</option><option value="confirmed">Confirmed</option><option value="cancelled">Cancelled</option><option value="completed">Completed</option><option value="no_show">No-show</option></select>
                    </article>)}
                  </div>
                </section>;
              })}
            </div>}
          </section>
        </div>
      </section>
    </main>
  );
}
