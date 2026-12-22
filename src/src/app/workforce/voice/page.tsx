"use client";

import WorkspaceIdentity from "@/components/workspace-identity";
import { useEffect, useMemo, useState, type FormEvent } from "react";

type VoiceEmployee = { id: string; name: string; retell_agent_id?: string | null; retell_from_number?: string | null };

type VoiceCall = {
  id: string;
  agent_id: string | null;
  agent_name?: string | null;
  contact_name?: string | null;
  provider_call_id: string | null;
  direction: "inbound" | "outbound";
  from_number: string | null;
  to_number: string | null;
  status: string;
  started_at: string | null;
  ended_at: string | null;
  duration_seconds: number;
  transcript: string | null;
  summary: string | null;
  sentiment: string | null;
  recording_url: string | null;
  outcome: string | null;
  created_at: string;
  metadata?: Record<string, unknown>;
};

const duration = (value: number) => {
  const seconds = Math.max(0, Number(value) || 0);
  return seconds >= 3600
    ? `${Math.floor(seconds / 3600)}h ${Math.floor((seconds % 3600) / 60)}m`
    : `${Math.floor(seconds / 60)}m ${seconds % 60}s`;
};

const statusClass = (status: string) =>
  ["completed", "transferred"].includes(status) ? "active" :
  ["failed", "no_answer"].includes(status) ? "failed" : "pending";

export default function VoicePage() {
  const [calls, setCalls] = useState<VoiceCall[]>([]);
  const [employees, setEmployees] = useState<VoiceEmployee[]>([]);
  const [newCallOpen, setNewCallOpen] = useState(false);
  const [selectedAgentId, setSelectedAgentId] = useState("");
  const [destination, setDestination] = useState("");
  const [placingCall, setPlacingCall] = useState(false);
  const [callRequestKey, setCallRequestKey] = useState("");
  const [notice, setNotice] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [filter, setFilter] = useState("all");
  const [query, setQuery] = useState("");

  useEffect(() => {
    let active = true;
    Promise.all([
      fetch("/api/voice/calls?limit=100", { cache: "no-store" }),
      fetch("/api/integrations/retell", { cache: "no-store" }),
    ]).then(async ([callsResponse, integrationResponse]) => {
      if (callsResponse.status === 401 || integrationResponse.status === 401) {
        window.location.href = "/auth/sign-in";
        return null;
      }
      const [callsBody, integrationBody] = await Promise.all([callsResponse.json(), integrationResponse.json()]);
      if (!callsResponse.ok) throw new Error(callsBody.error || "Could not load voice calls.");
      if (!integrationResponse.ok) throw new Error(integrationBody.error || "Could not load voice employees.");
      return { callsBody, integrationBody };
    }).then((result) => {
      if (!active || !result) return;
      setCalls(Array.isArray(result.callsBody.calls) ? result.callsBody.calls : []);
      const configured = (result.integrationBody.employees || []).filter((employee: VoiceEmployee) => employee.retell_agent_id && employee.retell_from_number);
      setEmployees(configured);
      if (configured.length) setSelectedAgentId((current) => current || configured[0].id);
    }).catch((cause) => {
      if (active) setError(cause instanceof Error ? cause.message : "Could not load voice calls.");
    }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, []);

  async function placeCall(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setPlacingCall(true);
    setError("");
    setNotice("");
    try {
      const requestKey = callRequestKey || window.crypto.randomUUID();
      setCallRequestKey(requestKey);
      const response = await fetch("/api/voice/calls", {
        method: "POST",
        headers: { "Content-Type": "application/json", "Idempotency-Key": requestKey },
        body: JSON.stringify({ agent_id: selectedAgentId, to_number: destination.trim() }),
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || "Could not start the call.");
      if (body.call) {
        const employee = employees.find((item) => item.id === selectedAgentId);
        setCalls((current) => [{ ...body.call, agent_name: employee?.name || "AI employee" }, ...current.filter((call) => call.id !== body.call.id)]);
      }
      setDestination("");
      setCallRequestKey("");
      setNewCallOpen(false);
      setNotice("Call request sent. The call will update as Retell reports its status.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not start the call.");
    } finally {
      setPlacingCall(false);
    }
  }

  const filtered = useMemo(() => calls.filter((call) => {
    const matchesFilter = filter === "all" || (filter === "inbound" || filter === "outbound"
      ? call.direction === filter : call.status === filter);
    const haystack = [call.from_number, call.to_number, call.summary, call.transcript, call.provider_call_id]
      .filter(Boolean).join(" ").toLowerCase();
    return matchesFilter && haystack.includes(query.toLowerCase().trim());
  }), [calls, filter, query]);

  const completed = calls.filter((call) => call.status === "completed").length;
  const totalSeconds = calls.reduce((sum, call) => sum + Number(call.duration_seconds || 0), 0);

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
          <a href="/workforce/crm"><span>◫</span> CRM & records</a><a href="/workforce/inventory"><span>▣</span> Inventory</a>
          <a href="/workforce/automations"><span>⌘</span> Automations</a>
          <a className="active" href="/workforce/voice"><span>◖</span> Voice calls</a>
          <a href="/workforce/reports"><span>▥</span> Reports</a>
          <a href="/workforce/integrations"><span>◉</span> Integrations</a>
        </nav>
      </aside>
      <section className="main-panel">
        <header className="topbar"><div className="breadcrumb"><a href="/workforce">Workspace</a> <span>/</span> Voice calls</div><div className="top-actions"><span className="live-status"><i/> Call activity</span></div></header>
        <div className="page-content">
          <div className="page-heading">
            <div><div className="eyebrow">CUSTOMER CONVERSATIONS</div><h1>Voice calls</h1><p>Inbound and outbound calls, recordings, transcripts and AI-generated summaries.</p></div>
            <div className="heading-actions"><a className="secondary-button" href="/workforce/integrations">Provider status</a><button className="primary-button" onClick={() => setNewCallOpen((value) => !value)}>＋ New outbound call</button></div>
          </div>
          {error && <div className="notice compact" role="alert">{error}</div>}
          {notice && <div className="notice compact" role="status">{notice}</div>}
          {newCallOpen && <form className="inline-create" onSubmit={placeCall}>
            <div><b>Start an outbound call</b><small>Choose a provisioned AI employee and enter the customer's phone number.</small></div>
            <select aria-label="AI employee" value={selectedAgentId} onChange={(event) => { setSelectedAgentId(event.target.value); setCallRequestKey(""); }} required disabled={!employees.length}>
              {employees.map((employee) => <option key={employee.id} value={employee.id}>{employee.name}</option>)}
            </select>
            <input aria-label="Destination phone number" type="tel" inputMode="tel" placeholder="+15551234567" value={destination} onChange={(event) => { setDestination(event.target.value); setCallRequestKey(""); }} pattern="^[+][1-9][0-9]{7,14}$" required />
            <button className="primary-button" disabled={placingCall || !employees.length}>{placingCall ? "Connecting…" : "Place call"}</button>
            <button type="button" className="cancel-button" onClick={() => { setNewCallOpen(false); setCallRequestKey(""); }}>Cancel</button>
            {!employees.length && <small>Voice is awaiting platform provisioning. Your team does not need to enter provider IDs or API keys.</small>}
          </form>}
          <div className="crm-summary-grid">
            <article><span>Total calls</span><strong>{calls.length.toLocaleString()}</strong><small>Latest 100 calls</small></article>
            <article><span>Completed calls</span><strong>{completed.toLocaleString()}</strong><small>{calls.length ? Math.round(completed / calls.length * 100) : 0}% of listed calls</small></article>
            <article><span>Total talk time</span><strong>{duration(totalSeconds)}</strong><small>Across listed calls</small></article>
          </div>
          <section className="panel-card reports-table">
            <div className="section-head"><div><h2>Call history</h2><p>Open a call to review its summary, transcript and recording.</p></div></div>
            <div className="crm-toolbar">
              <input aria-label="Search calls" placeholder="Search phone number, summary or call ID…" value={query} onChange={(event) => setQuery(event.target.value)} />
              <select aria-label="Filter calls" value={filter} onChange={(event) => setFilter(event.target.value)}>
                <option value="all">All calls</option><option value="inbound">Inbound</option><option value="outbound">Outbound</option>
                <option value="completed">Completed</option><option value="failed">Failed</option><option value="no_answer">No answer</option><option value="transferred">Transferred</option>
              </select>
            </div>
            {loading ? <p className="loading-line">Loading call history…</p> : filtered.length ? (
              <div className="table-scroll"><table><thead><tr><th>CALL</th><th>DIRECTION</th><th>STATUS</th><th>DURATION</th><th>DATE</th><th>DETAILS</th></tr></thead>
                <tbody>{filtered.map((call) => (
                  <tr key={call.id}>
                    <td><b>{call.contact_name || (call.direction === "inbound" ? call.from_number || "Unknown caller" : call.to_number || "Unknown destination")}</b><small className="crm-subcell">{call.agent_name || "AI employee"} · {call.provider_call_id || "Provider call"}</small></td>
                    <td>{call.direction === "inbound" ? "Incoming" : "Outgoing"}</td>
                    <td><span className={`status-pill ${statusClass(call.status)}`}>{call.status.replaceAll("_", " ")}</span></td>
                    <td>{duration(call.duration_seconds)}</td>
                    <td>{new Date(call.started_at || call.created_at).toLocaleString()}</td>
                    <td><details className="call-details"><summary>Review call</summary>
                      <div className="call-detail-body">
                        {call.summary && <><b>AI summary</b><p>{call.summary}</p></>}
                        {call.sentiment && <p><b>Sentiment:</b> {call.sentiment}</p>}
                        {call.outcome && <p><b>Outcome:</b> {call.outcome}</p>}
                        {call.recording_url && <p><a href={call.recording_url} target="_blank" rel="noreferrer">Open recording ↗</a></p>}
                        {call.transcript && <><b>Transcript</b><pre>{call.transcript}</pre></>}
                        {!call.summary && !call.transcript && !call.recording_url && <p>Call details will appear when Retell finishes processing this call.</p>}
                      </div>
                    </details></td>
                  </tr>
                ))}</tbody></table></div>
            ) : <div className="muted-empty"><span>◖</span><p>{calls.length ? "No calls match your search." : "No voice calls yet. Once the platform owner connects Retell and assigns a number, call activity will appear here."}</p></div>}
          </section>
        </div>
      </section>
    </main>
  );
}
