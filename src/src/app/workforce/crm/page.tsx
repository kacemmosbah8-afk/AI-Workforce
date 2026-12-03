"use client";

import WorkspaceIdentity from "@/components/workspace-identity";

import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";

type Tab = "contacts" | "deals" | "orders" | "tasks" | "appointments";
const orderStatusTransitions: Record<string, string[]> = {
  new: ["confirmed", "processing", "cancelled"],
  confirmed: ["processing", "cancelled"],
  processing: ["shipped", "cancelled"],
  shipped: ["delivered", "returned"],
  delivered: ["returned"],
  cancelled: [],
  returned: [],
};
const dealStages = [
  { key: "lead", label: "New lead" },
  { key: "qualified", label: "Qualified" },
  { key: "proposal", label: "Proposal" },
  { key: "negotiation", label: "Negotiation" },
  { key: "won", label: "Won" },
  { key: "lost", label: "Lost" },
] as const;
const orderStatusLabels: Record<string, string> = {
  new: "New", confirmed: "Confirmed", processing: "Processing", shipped: "Shipped",
  delivered: "Delivered", cancelled: "Cancelled", returned: "Returned",
};

export default function CRMPage() {
  const [tab, setTab] = useState<Tab>("contacts");
  const [dealView, setDealView] = useState<"board" | "table">("board");
  const [data, setData] = useState<any>({ contacts: [], deals: [], orders: [], tasks: [], appointments: [] });
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [showCreate, setShowCreate] = useState(false);
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [selectedContact, setSelectedContact] = useState<any>(null);
  const [timeline, setTimeline] = useState<any[]>([]);
  const [timelineLoading, setTimelineLoading] = useState(false);
  const [members, setMembers] = useState<any[]>([]);
  const [showCreateDeal, setShowCreateDeal] = useState(false);
  const [dealTitle, setDealTitle] = useState("");
  const [dealContactId, setDealContactId] = useState("");
  const [dealAmount, setDealAmount] = useState("0");
  const [dealCurrency, setDealCurrency] = useState("USD");
  const [dealStage, setDealStage] = useState("lead");
  const [dealProbability, setDealProbability] = useState("10");
  const [dealCloseDate, setDealCloseDate] = useState("");
  const [dealOwnerId, setDealOwnerId] = useState("");
  const [dealSource, setDealSource] = useState("");
  const [dealNotes, setDealNotes] = useState("");

  const refresh = useCallback(async () => {
    const [contacts, deals, orders, tasks, appointments, team] = await Promise.all([
      fetch("/api/contacts", { cache: "no-store" }),
      fetch("/api/deals", { cache: "no-store" }),
      fetch("/api/orders", { cache: "no-store" }),
      fetch("/api/tasks", { cache: "no-store" }),
      fetch("/api/appointments", { cache: "no-store" }),
      fetch("/api/workspace/members", { cache: "no-store" }),
    ]);
    if ([contacts, deals, orders, tasks, appointments, team].some((response) => response.status === 401)) {
      window.location.href = "/auth/sign-in"; return;
    }
    const [c, d, o, t, a, m] = await Promise.all([contacts.json(), deals.json(), orders.json(), tasks.json(), appointments.json(), team.json()]);
    if ([contacts, deals, orders, tasks, appointments, team].some((response) => !response.ok)) {
      throw new Error(c.error || d.error || o.error || t.error || a.error || "Could not load CRM records.");
    }
    setData({ contacts: c.contacts || [], deals: d.deals || [], orders: o.orders || [], tasks: t.tasks || [], appointments: a.appointments || [] });
    setMembers(m.members || []);
  }, []);

  useEffect(() => {
    void refresh().catch((cause) => setError(cause.message || "Could not load CRM."))
      .finally(() => setLoading(false));
  }, [refresh]);

  const records = useMemo(() => {
    const list = data[tab] || [];
    const query = search.trim().toLowerCase();
    if (!query) return list;
    return list.filter((row: any) => JSON.stringify(row).toLowerCase().includes(query));
  }, [data, tab, search]);

  async function createContact(event: FormEvent) {
    event.preventDefault(); setSaving(true); setError(""); setNotice("");
    try {
      const response = await fetch("/api/contacts", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, phone, email }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Could not create contact.");
      setNotice(result.duplicate ? "This contact already exists. Existing record opened in your CRM." : "Contact added to your CRM.");
      setName(""); setPhone(""); setEmail(""); setShowCreate(false); await refresh();
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Could not create contact."); }
    finally { setSaving(false); }
  }

  async function updateContact(id: string, patch: { lifecycle_stage?: string; assigned_user_id?: string | null }) {
    setError(""); setNotice("");
    const response = await fetch("/api/contacts/" + encodeURIComponent(id), {
      method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(patch),
    });
    const result = await response.json();
    if (!response.ok) { setError(result.error || "Could not update customer."); return; }
    setData((current: any) => ({ ...current, contacts: current.contacts.map((contact: any) => contact.id === id ? result.contact : contact) }));
    if (selectedContact?.id === id) setSelectedContact(result.contact);
    setNotice("Customer record updated.");
  }

  async function createDeal(event: FormEvent) {
    event.preventDefault(); setSaving(true); setError(""); setNotice("");
    try {
      const response = await fetch("/api/deals", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contact_id: dealContactId, title: dealTitle, amount: Number(dealAmount),
          currency: dealCurrency, stage: dealStage, probability: Number(dealProbability),
          expected_close_date: dealCloseDate || null, owner_user_id: dealOwnerId || null,
          source: dealSource, notes: dealNotes,
        }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Could not create deal.");
      setNotice("Opportunity added to your sales pipeline.");
      setDealTitle(""); setDealContactId(""); setDealAmount("0"); setDealCurrency("USD");
      setDealStage("lead"); setDealProbability("10"); setDealCloseDate(""); setDealOwnerId("");
      setDealSource(""); setDealNotes("");
      setShowCreateDeal(false);
      await refresh();
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Could not create deal."); }
    finally { setSaving(false); }
  }

  async function updateDeal(id: string, patch: Record<string, unknown>) {
    setError(""); setNotice("");
    const response = await fetch("/api/deals/" + encodeURIComponent(id), {
      method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(patch),
    });
    const result = await response.json();
    if (!response.ok) { setError(result.error || "Could not update opportunity."); return; }
    await refresh();
    setNotice("Sales opportunity updated.");
  }

  async function updateStatus(kind: "orders" | "tasks" | "appointments", id: string, status: string) {
    setError(""); setNotice("");
    const response = await fetch("/api/" + kind + "/" + encodeURIComponent(id), {
      method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ status }),
    });
    const result = await response.json();
    if (!response.ok) { setError(result.error || "Could not update record."); return; }
    setNotice("Record updated."); await refresh();
  }

  useEffect(() => {
    if (!selectedContact?.id) { setTimeline([]); return; }
    let active = true;
    setTimelineLoading(true);
    fetch("/api/contacts/" + encodeURIComponent(selectedContact.id) + "/timeline", { cache: "no-store" })
      .then(async (response) => {
        const result = await response.json();
        if (!response.ok) throw new Error(result.error || "Could not load customer activity.");
        if (active) setTimeline(result.events || []);
      })
      .catch((cause) => { if (active) setError(cause instanceof Error ? cause.message : "Could not load customer activity."); })
      .finally(() => { if (active) setTimelineLoading(false); });
    return () => { active = false; };
  }, [selectedContact?.id]);

  const tabs: { key: Tab; label: string; count: number }[] = [
    { key: "contacts", label: "Contacts", count: data.contacts.length },
    { key: "deals", label: "Deals", count: data.deals.length },
    { key: "orders", label: "Orders", count: data.orders.length },
    { key: "tasks", label: "Tasks", count: data.tasks.length },
    { key: "appointments", label: "Appointments", count: data.appointments.length },
  ];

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
          <a className="active" href="/workforce/crm"><span>◫</span> CRM & records</a><a href="/workforce/inventory"><span>▣</span> Inventory</a>
          <a href="/workforce/agents"><span>◈</span> AI employees</a>
          <a href="/workforce/reports"><span>▥</span> Reports</a>
          <a href="/workforce/automations"><span>⌘</span> Automations</a>
          <a href="/workforce/voice"><span>◖</span> Voice calls</a>
          <a href="/workforce/reports"><span>▥</span> Reports</a>
          <a href="/workforce/integrations"><span>◉</span> Integrations</a>
        </nav>
      </aside>
      <section className="main-panel">
        <header className="topbar"><div className="breadcrumb"><a href="/workforce">Workspace</a> <span>/</span> CRM</div><div className="top-actions"><span className="live-status"><i/> Workspace records</span></div></header>
        <div className="page-content">
          <div className="page-heading"><div><div className="eyebrow">CUSTOMER RELATIONSHIPS & OPERATIONS</div><h1>CRM & records</h1><p>Manage customers, sales opportunities, orders, tasks and appointments from one place.</p></div><div className="top-actions"><button className="secondary-button" onClick={() => { setTab("contacts"); setShowCreate((value) => !value); }}>＋ Add contact</button>{tab === "deals" && <button className="primary-button" onClick={() => setShowCreateDeal((value) => !value)}>＋ Add deal</button>}</div></div>
          {error && <div className="notice compact" role="alert">{error}</div>}
          {notice && <div className="notice compact" role="status">{notice}</div>}
          {showCreate && <form className="crm-create-form" onSubmit={createContact}>
            <div><b>New customer contact</b><small>Save a customer profile for your team and AI employees.</small></div>
            <input value={name} onChange={(event) => setName(event.target.value)} placeholder="Full name" maxLength={160} required/>
            <input value={phone} onChange={(event) => setPhone(event.target.value)} placeholder="Phone (+966…)" inputMode="tel"/>
            <input value={email} onChange={(event) => setEmail(event.target.value)} placeholder="Email address" type="email"/>
            <button className="primary-button" disabled={saving}>{saving ? "Saving…" : "Save contact"}</button>
            <button type="button" className="cancel-button" onClick={() => setShowCreate(false)}>Cancel</button>
          </form>}
          {showCreateDeal && tab === "deals" && <form className="crm-create-form" onSubmit={createDeal}>
            <div><b>New sales opportunity</b><small>Track expected revenue, pipeline stage and deal ownership.</small></div>
            <input value={dealTitle} onChange={(event) => setDealTitle(event.target.value)} placeholder="Opportunity name" maxLength={200} required/>
            <select value={dealContactId} onChange={(event) => setDealContactId(event.target.value)} required>
              <option value="">Select customer</option>{data.contacts.map((contact: any) => <option key={contact.id} value={contact.id}>{contact.name || contact.email || contact.phone || "Customer"}</option>)}
            </select>
            <input value={dealAmount} onChange={(event) => setDealAmount(event.target.value)} type="number" min="0" step="0.01" placeholder="Amount"/>
            <select value={dealCurrency} onChange={(event) => setDealCurrency(event.target.value)}><option value="USD">USD</option><option value="EUR">EUR</option><option value="DZD">DZD</option><option value="SAR">SAR</option><option value="GBP">GBP</option></select>
            <select value={dealStage} onChange={(event) => setDealStage(event.target.value)}><option value="lead">Lead</option><option value="qualified">Qualified</option><option value="proposal">Proposal</option><option value="negotiation">Negotiation</option><option value="won">Won</option><option value="lost">Lost</option></select>
            <input value={dealProbability} onChange={(event) => setDealProbability(event.target.value)} type="number" min="0" max="100" step="1" placeholder="Probability %"/>
            <input value={dealCloseDate} onChange={(event) => setDealCloseDate(event.target.value)} type="date" aria-label="Expected close date"/>
            <select value={dealOwnerId} onChange={(event) => setDealOwnerId(event.target.value)}><option value="">Unassigned owner</option>{members.map((member: any) => <option key={member.user_id} value={member.user_id}>{member.full_name || member.email}</option>)}</select>
            <input value={dealSource} onChange={(event) => setDealSource(event.target.value)} placeholder="Lead source (optional)" maxLength={120}/>
            <textarea value={dealNotes} onChange={(event) => setDealNotes(event.target.value)} placeholder="Deal notes (optional)" rows={2} maxLength={5000}/>
            <button className="primary-button" disabled={saving || !data.contacts.length}>{saving ? "Saving…" : "Create opportunity"}</button>
            <button type="button" className="cancel-button" onClick={() => setShowCreateDeal(false)}>Cancel</button>
          </form>}
          <div className="crm-summary-grid">
            <article><span>Contacts</span><strong>{data.contacts.length}</strong><small>Customer profiles</small></article>
            <article><span>Active opportunities</span><strong>{data.deals.filter((deal: any) => !["won","lost"].includes(deal.stage)).length}</strong><small>Open sales pipeline</small></article>
            <article><span>Orders</span><strong>{data.orders.length}</strong><small>Tracked transactions</small></article>
            <article><span>Open tasks</span><strong>{data.tasks.filter((task: any) => !["completed","cancelled"].includes(task.status)).length}</strong><small>Work to complete</small></article>
            <article><span>Appointments</span><strong>{data.appointments.length}</strong><small>Scheduled bookings</small></article>
          </div>
          <section className="panel-card crm-records-card">
            <div className="crm-toolbar">
              <div className="crm-tabs">{tabs.map((item) => <button key={item.key} className={tab === item.key ? "active" : ""} onClick={() => setTab(item.key)}>{item.label}<span>{item.count}</span></button>)}</div>
              {tab === "deals" && <div className="crm-view-toggle" role="group" aria-label="Opportunity view"><button type="button" aria-pressed={dealView === "board"} className={dealView === "board" ? "active" : ""} onClick={() => setDealView("board")}>Board</button><button type="button" aria-pressed={dealView === "table"} className={dealView === "table" ? "active" : ""} onClick={() => setDealView("table")}>Table</button></div>}<input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search records…" aria-label="Search CRM records"/>
            </div>
            {loading ? <p className="loading-line">Loading CRM records…</p> : records.length === 0 ? <div className="muted-empty"><span>◫</span><p>No {tab} found. Add a contact or let your AI employees create records as they work.</p></div> :
              <div className="table-scroll">
                {tab === "contacts" && <table><thead><tr><th>CONTACT</th><th>PIPELINE</th><th>OWNER</th><th>PHONE</th><th>EMAIL</th><th>SOURCE</th><th>ADDED</th></tr></thead><tbody>{records.map((row: any) => <tr key={row.id}><td><button type="button" className="text-button" onClick={() => setSelectedContact(row)}><b>{row.name || "Unnamed contact"}</b><small>View customer history</small></button></td><td><select aria-label={"Pipeline stage for " + (row.name || "contact")} value={row.lifecycle_stage || "lead"} onChange={(event) => void updateContact(row.id, { lifecycle_stage: event.target.value })}><option value="lead">Lead</option><option value="qualified">Qualified</option><option value="proposal">Proposal</option><option value="customer">Customer</option><option value="lost">Lost</option></select></td><td><select aria-label={"Owner for " + (row.name || "contact")} value={row.assigned_user_id || ""} onChange={(event) => void updateContact(row.id, { assigned_user_id: event.target.value || null })}><option value="">Unassigned</option>{members.map((member: any) => <option key={member.user_id} value={member.user_id}>{member.full_name || member.email || member.user_id.slice(0, 8)}</option>)}</select></td><td>{row.phone || "—"}</td><td>{row.email || "—"}</td><td>{row.channel || "—"}</td><td>{new Date(row.created_at).toLocaleDateString()}</td></tr>)}</tbody></table>}
                {tab === "deals" && dealView === "board" && <div className="crm-deal-board">{dealStages.map((stage) => {
                  const stageDeals = records.filter((deal: any) => deal.stage === stage.key);
                  const stageTotals = Array.from(new Set(stageDeals.map((deal: any) => deal.currency))).map((currency) => {
                    const amount = stageDeals.filter((deal: any) => deal.currency === currency)
                      .reduce((total: number, deal: any) => total + Number(deal.amount || 0), 0);
                    return currency + " " + amount.toLocaleString(undefined,{maximumFractionDigits:0});
                  });
                  return <section className="crm-deal-column" key={stage.key}>
                    <header><div><b>{stage.label}</b><small>{stageDeals.length} {stageDeals.length === 1 ? "opportunity" : "opportunities"}</small></div><span>{stageTotals.length ? stageTotals.join(" · ") : "—"}</span></header>
                    <div className="crm-deal-column-cards">{stageDeals.map((deal: any) => <article className="crm-deal-card" key={deal.id}>
                      <div className="crm-deal-card-title"><b>{deal.title}</b><small>{deal.contact_name || "Customer"}</small></div>
                      <strong>{deal.currency} {Number(deal.amount).toLocaleString(undefined,{minimumFractionDigits:2,maximumFractionDigits:2})}</strong>
                      <div className="crm-deal-probability"><span style={{width: Math.max(0,Math.min(100,Number(deal.probability)||0)) + "%"}}/></div>
                      <footer><small>{Number(deal.probability)||0}% probability</small><select aria-label={"Move " + deal.title + " to stage"} value={deal.stage} onChange={(event) => void updateDeal(deal.id,{stage:event.target.value,probability:event.target.value === "won" ? 100 : event.target.value === "lost" ? 0 : deal.probability})}>{dealStages.map((option) => <option key={option.key} value={option.key}>{option.label}</option>)}</select></footer>
                      {deal.expected_close_date && <small className="crm-deal-close">Expected {new Date(deal.expected_close_date).toLocaleDateString()}</small>}
                    </article>)}
                    {!stageDeals.length && <div className="crm-deal-empty">No opportunities yet</div>}
                    </div>
                  </section>;
                })}</div>}
                {tab === "deals" && dealView === "table" && <table><thead><tr><th>OPPORTUNITY</th><th>CUSTOMER</th><th>VALUE</th><th>STAGE</th><th>PROBABILITY</th><th>EXPECTED CLOSE</th><th>OWNER</th></tr></thead><tbody>{records.map((row: any) => <tr key={row.id}><td><b>{row.title}</b><small className="crm-subcell">{row.source || "Direct"}</small></td><td>{row.contact_name || "Customer"}</td><td>{row.currency} {Number(row.amount).toLocaleString(undefined,{minimumFractionDigits:2,maximumFractionDigits:2})}</td><td><select aria-label={"Stage for " + row.title} value={row.stage} onChange={(event) => void updateDeal(row.id,{stage:event.target.value,probability:event.target.value === "won" ? 100 : event.target.value === "lost" ? 0 : row.probability})}>{dealStages.map((stage) => <option key={stage.key} value={stage.key}>{stage.label}</option>)}</select></td><td>{row.probability}%</td><td>{row.expected_close_date ? new Date(row.expected_close_date).toLocaleDateString() : "—"}</td><td><select aria-label={"Owner for " + row.title} value={row.owner_user_id || ""} onChange={(event) => void updateDeal(row.id,{owner_user_id:event.target.value || null})}><option value="">Unassigned</option>{members.map((member:any)=><option key={member.user_id} value={member.user_id}>{member.full_name || member.email}</option>)}</select></td></tr>)}</tbody></table>}
                {tab === "orders" && <table><thead><tr><th>ORDER</th><th>CUSTOMER</th><th>TOTAL</th><th>STATUS</th><th>UPDATE</th></tr></thead><tbody>{records.map((row: any) => <tr key={row.id}><td><b>#{String(row.id).slice(0,8).toUpperCase()}</b></td><td>{row.contact_name || "Customer"}</td><td>{row.currency || ""} {row.total_minor != null ? (Number(row.total_minor)/100).toFixed(2) : "—"}</td><td>{row.status}</td><td><select value={row.status} onChange={(event) => void updateStatus("orders",row.id,event.target.value)}>{[row.status,...(orderStatusTransitions[row.status]||[])].map((status:string)=><option key={status} value={status}>{orderStatusLabels[status]||status}</option>)}</select></td></tr>)}</tbody></table>}
                {tab === "tasks" && <table><thead><tr><th>TASK</th><th>PRIORITY</th><th>DUE</th><th>STATUS</th><th>UPDATE</th></tr></thead><tbody>{records.map((row: any) => <tr key={row.id}><td><b>{row.title}</b></td><td>{row.priority}</td><td>{row.due_at ? new Date(row.due_at).toLocaleDateString() : "—"}</td><td>{row.status}</td><td><select value={row.status} onChange={(event) => void updateStatus("tasks",row.id,event.target.value)}><option value="open">Open</option><option value="in_progress">In progress</option><option value="waiting">Waiting</option><option value="completed">Completed</option><option value="cancelled">Cancelled</option></select></td></tr>)}</tbody></table>}
                {tab === "appointments" && <table><thead><tr><th>CUSTOMER</th><th>SERVICE</th><th>START</th><th>STATUS</th><th>UPDATE</th></tr></thead><tbody>{records.map((row: any) => <tr key={row.id}><td><b>{row.customer_name}</b><small className="crm-subcell">{row.customer_phone || ""}</small></td><td>{row.service_name}</td><td>{new Date(row.starts_at).toLocaleString()}</td><td>{row.status}</td><td><select value={row.status} onChange={(event) => void updateStatus("appointments",row.id,event.target.value)}><option value="pending">Pending</option><option value="confirmed">Confirmed</option><option value="cancelled">Cancelled</option><option value="completed">Completed</option><option value="no_show">No show</option></select></td></tr>)}</tbody></table>}
              </div>
            }
          </section>
          {selectedContact && <section className="panel-card crm-records-card" aria-live="polite">
            <div className="crm-toolbar"><div><div className="eyebrow">CUSTOMER PROFILE</div><h2>{selectedContact.name || "Unnamed contact"}</h2><p>{selectedContact.phone || selectedContact.email || "No contact details"}</p></div><button type="button" className="cancel-button" onClick={() => setSelectedContact(null)}>Close</button></div>
            <div className="crm-contact-controls"><label>Pipeline stage<select value={selectedContact.lifecycle_stage || "lead"} onChange={(event) => void updateContact(selectedContact.id, { lifecycle_stage: event.target.value })}><option value="lead">Lead</option><option value="qualified">Qualified</option><option value="proposal">Proposal</option><option value="customer">Customer</option><option value="lost">Lost</option></select></label><label>Account owner<select value={selectedContact.assigned_user_id || ""} onChange={(event) => void updateContact(selectedContact.id, { assigned_user_id: event.target.value || null })}><option value="">Unassigned</option>{members.map((member: any) => <option key={member.user_id} value={member.user_id}>{member.full_name || member.email || member.user_id.slice(0, 8)}</option>)}</select></label></div>
            <h3>Activity timeline</h3>
            {timelineLoading ? <p className="loading-line">Loading customer history…</p> : timeline.length === 0 ? <div className="muted-empty"><p>No conversations or orders are linked to this customer yet.</p></div> :
              <ol className="crm-timeline">{timeline.map((event:any) => <li key={event.id}><div><b>{event.title}</b><span>{event.status}</span></div><time>{new Date(event.occurred_at).toLocaleString()}</time>{event.summary && <p>{event.summary}</p>}</li>)}</ol>}
          </section>}
        </div>
      </section>
    </main>
  );
}
