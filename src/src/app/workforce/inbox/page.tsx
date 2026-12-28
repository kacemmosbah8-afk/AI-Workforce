"use client";

import WorkspaceIdentity from "@/components/workspace-identity";

import { useCallback, useEffect, useState, type FormEvent } from "react";

type TeamMember = { user_id: string; role: string; full_name?: string | null; email: string; avatar_url?: string | null };

type InternalNote = { id: string; content: string; author_name?: string; created_at: string };

type Conversation = {
  id: string;
  contact_name?: string;
  phone?: string;
  email?: string;
  agent_name?: string;
  channel?: string;
  status?: string;
  last_message?: string;
  assigned_user_id?: string | null;
  assigned_user_name?: string | null;
};

export default function InboxPage() {
  const [items, setItems] = useState<Conversation[]>([]);
  const [selected, setSelected] = useState<Conversation | null>(null);
  const [messages, setMessages] = useState<any[]>([]);
  const [notes, setNotes] = useState<InternalNote[]>([]);
  const [noteDraft, setNoteDraft] = useState("");
  const [draft, setDraft] = useState("");
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [currentUserId, setCurrentUserId] = useState<string | null>(null);
  const [teamMembers, setTeamMembers] = useState<TeamMember[]>([]);
  const [searchDraft, setSearchDraft] = useState("");
  const [filters, setFilters] = useState({ q: "", channel: "", status: "" });

  const loadConversations = useCallback(async () => {
    const params = new URLSearchParams();
    if (filters.q) params.set("q", filters.q);
    if (filters.channel) params.set("channel", filters.channel);
    if (filters.status) params.set("status", filters.status);
    const response = await fetch("/api/conversations" + (params.size ? "?" + params.toString() : ""), { cache: "no-store" });
    if (response.status === 401) { window.location.href = "/auth/sign-in"; return; }
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "Could not load conversations.");
    const next: Conversation[] = data.conversations || [];
    setCurrentUserId(data.current_user_id || null);
    setItems(next);
    setSelected((current) => next.find((item) => item.id === current?.id) || next[0] || null);
  }, [filters]);

  useEffect(() => {
    let active = true;
    void fetch("/api/workspace/members", { cache: "no-store" }).then(async (response) => {
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not load team members.");
      if (active) setTeamMembers(data.members || []);
    }).catch((cause) => { if (active) setError(cause.message || "Could not load team members."); });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    let active = true;
    void loadConversations().catch((cause) => { if (active) setError(cause.message || "Could not load conversations."); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [loadConversations]);

  useEffect(() => {
    setMessages([]);
    setNotes([]);
    setError("");
    setNotice("");
    if (!selected?.id) return;
    const conversationId = selected.id;
    const controller = new AbortController();
    let active = true;
    let inFlight = false;
    async function refreshThread() {
      if (inFlight) return;
      inFlight = true;
      try {
        const base = "/api/conversations/" + encodeURIComponent(conversationId);
        const [messageResponse, noteResponse] = await Promise.all([
          fetch(base + "/messages", { cache: "no-store", signal: controller.signal }),
          fetch(base + "/notes", { cache: "no-store", signal: controller.signal }),
        ]);
        const [messageData, noteData] = await Promise.all([messageResponse.json(), noteResponse.json()]);
        if (!messageResponse.ok) throw new Error(messageData.error || "Could not load messages.");
        if (!noteResponse.ok) throw new Error(noteData.error || "Could not load internal notes.");
        if (active) {
          setMessages(messageData.messages || []);
          setNotes(noteData.notes || []);
        }
      } catch (cause) {
        if (active) setError(cause instanceof Error ? cause.message : "Could not load conversation.");
      } finally {
        inFlight = false;
      }
    }
    void refreshThread();
    const refresh = window.setInterval(() => void refreshThread(), 8000);
    return () => { active = false; controller.abort(); window.clearInterval(refresh); };
  }, [selected?.id]);

  function applyFilters(event: FormEvent) {
    event.preventDefault();
    setFilters({ q: searchDraft.trim(), channel: filters.channel, status: filters.status });
  }

  function updateFilter(key: "channel" | "status", value: string) {
    setFilters((current) => ({ ...current, [key]: value }));
  }

  async function sendMessage(event: FormEvent) {
    event.preventDefault();
    if (!selected || !draft.trim() || sending) return;
    setSending(true); setError(""); setNotice("");
    try {
      const response = await fetch("/api/conversations/" + encodeURIComponent(selected.id) + "/messages", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ content: draft.trim() }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not send message.");
      setDraft("");
      setMessages((current) => [...current, data.message]);
      setNotice(data.ambiguous ? "Delivery outcome is uncertain. Check WhatsApp before resending; a human handoff has been opened." : data.message?.status === "sent" ? "Message sent." : data.message?.status === "failed" ? "Message could not be delivered. Check the WhatsApp connection and plan limits." : "Message queued. Delivery status will update when Meta responds.");
      await loadConversations();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not send message.");
    } finally { setSending(false); }
  }

  async function addInternalNote(event: FormEvent) {
    event.preventDefault();
    if (!selected || !noteDraft.trim() || sending) return;
    setSending(true); setError(""); setNotice("");
    try {
      const response = await fetch("/api/conversations/" + encodeURIComponent(selected.id) + "/notes", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ content: noteDraft.trim() }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not save internal note.");
      setNoteDraft("");
      setNotes((current) => [...current, data.note]);
      setNotice("Private team note added. It is not visible to the customer.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not save internal note.");
    } finally { setSending(false); }
  }

  async function assignConversation(userId: string) {
    if (!selected || sending) return;
    setSending(true); setError(""); setNotice("");
    try {
      const response = await fetch("/api/conversations/" + encodeURIComponent(selected.id) + "/assignment", {
        method: "PATCH", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ assigned_user_id: userId || null }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not assign conversation.");
      setNotice(userId ? "Conversation assigned to the selected teammate." : "Conversation returned to the unassigned queue.");
      await loadConversations();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not assign conversation.");
    } finally { setSending(false); }
  }

  async function handoff() {
    if (!selected) return;
    setSending(true); setError(""); setNotice("");
    try {
      const response = await fetch("/api/conversations/" + encodeURIComponent(selected.id) + "/handoff", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ reason: "Assigned to the human team from Inbox" }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not hand off this conversation.");
      setNotice("Conversation handed to your human team.");
      await loadConversations();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not hand off this conversation.");
    } finally { setSending(false); }
  }

  return (
    <main className="app-shell">
      <aside className="sidebar">
        <a className="brand" href="/workforce"><span className="brand-mark">W</span><span>workforce<span className="brand-dot">.</span></span></a>
        <WorkspaceIdentity />
        <div className="nav-label">WORKSPACE</div>
        <nav className="side-nav">
          <a href="/workforce"><span>▦</span> Overview</a>
          <a className="active" href="/workforce/inbox"><span>▤</span> Inbox</a>
          <a href="/workforce/live-chat"><span>▣</span> Live Chat</a>
          <a href="/workforce/calendar"><span>▦</span> Calendar</a>
          <a href="/workforce/tasks"><span>☑</span> Tasks</a>
          <a href="/workforce/handoffs"><span>↗</span> Human handoffs</a>
          <a href="/workforce#employees"><span>◈</span> AI employees</a>
          <a href="/workforce/crm"><span>◫</span> CRM & records</a>
          <a href="/workforce/inventory"><span>▣</span> Inventory</a>
          <a href="/workforce/reports"><span>▥</span> Reports</a>
          <a href="/whatsapp"><span>◉</span> Channels</a>
        </nav>
      </aside>
      <section className="main-panel">
        <header className="topbar"><div className="breadcrumb"><a href="/workforce">Workspace</a> <span>/</span> Inbox</div><div className="top-actions"><span className="live-status"><i/> Conversation center</span></div></header>
        <div className="page-content inbox-page-content">
          <div className="page-heading"><div><div className="eyebrow">CUSTOMER EXPERIENCE</div><h1>Team inbox</h1><p>One place for conversations handled by your AI employees and human team.</p></div><button className="secondary-button" onClick={() => void loadConversations()}>↻ Refresh</button></div>
          {error && <div className="notice compact" role="alert">{error}</div>}
          {notice && <div className="notice compact" role="status">{notice}</div>}
          <section className="inbox-layout">
            <div className="inbox-list-panel">
              <div className="inbox-list-heading"><b>Conversations</b><span>{items.length}</span></div>
              <form className="inbox-filters" onSubmit={applyFilters}>
                <input aria-label="Search conversations" value={searchDraft} onChange={(event) => setSearchDraft(event.target.value)} placeholder="Search name, email, phone or message" maxLength={120}/>
                <div className="inbox-filter-row">
                  <select aria-label="Filter by channel" value={filters.channel} onChange={(event) => updateFilter("channel", event.target.value)}>
                    <option value="">All channels</option><option value="whatsapp">WhatsApp</option><option value="instagram">Instagram</option><option value="email">Email</option><option value="webchat">Live chat</option>
                  </select>
                  <select aria-label="Filter by status" value={filters.status} onChange={(event) => updateFilter("status", event.target.value)}>
                    <option value="">All statuses</option><option value="open">Open</option><option value="pending">Pending</option><option value="handed_off">Handed off</option><option value="closed">Closed</option><option value="archived">Archived</option>
                  </select>
                </div>
                <button className="secondary-button" type="submit">Search conversations</button>
              </form>
              {loading ? <p className="inbox-empty">Loading conversations…</p> : items.length === 0 ? <p className="inbox-empty">No conversations match these filters. Clear the search or connect another channel to receive more messages.</p> :
                items.map((item) => (
                  <button type="button" key={item.id} className={"inbox-conversation " + (selected?.id === item.id ? "selected" : "")} disabled={sending} onClick={() => { if (selected?.id !== item.id) { setDraft(""); setNoteDraft(""); } setSelected(item); }}>
                    <span className="inbox-contact-avatar">{(item.contact_name || item.phone || "C").slice(0,1).toUpperCase()}</span>
                    <span className="inbox-conversation-copy"><strong>{item.contact_name || item.phone || "Customer"}</strong><small>{item.last_message || "No messages yet"}</small><em>{item.agent_name || "Unassigned"} · {(item.channel || "channel").replace("webchat", "Live chat").replace("instagram", "Instagram").replace("email", "Email")}</em></span>
                    <span className={"inbox-status " + (item.status || "open")}>{item.status || "open"}</span>
                  </button>
                ))
              }
            </div>
            <div className="inbox-thread-panel">
              {!selected ? <div className="inbox-thread-empty"><span>▤</span><h3>Select a conversation</h3><p>Customer messages and replies will appear here.</p></div> : <>
                <div className="inbox-thread-header"><div><strong>{selected.contact_name || selected.phone || "Customer"}</strong><small>{selected.phone || selected.email || "Customer"} · {selected.agent_name || "AI employee"} · {selected.assigned_user_name || (selected.assigned_user_id ? "Assigned to team member" : "Unassigned")}</small></div><div className="inbox-assignment-controls"><select aria-label="Assign conversation to teammate" value={selected.assigned_user_id || ""} disabled={sending || selected.status === "closed" || selected.status === "archived"} onChange={(event) => void assignConversation(event.target.value)}><option value="">Unassigned</option>{teamMembers.map((member) => <option key={member.user_id} value={member.user_id}>{member.full_name || member.email} · {member.role}</option>)}</select><button className="secondary-button" disabled={sending || selected.assigned_user_id === currentUserId || selected.status === "closed" || selected.status === "archived"} onClick={handoff}>{selected.assigned_user_id === currentUserId ? "Assigned to you" : "Take conversation"}</button></div></div>
                <div className="inbox-messages">
                  {messages.length === 0 ? <p className="inbox-empty">No messages in this conversation.</p> : messages.map((message) => (
                    <div key={message.id} className={"inbox-message " + (message.direction === "outbound" ? "outbound" : "inbound")}>
                      <span>{message.content}</span>
                      <small>{message.sender_type} · {new Date(message.created_at).toLocaleString()} · {message.metadata?.delivery_state === "unknown" ? "Delivery uncertain — verify before resending" : message.status}</small>
                    </div>
                  ))}
                </div>
                <section className="inbox-internal-notes" aria-label="Private team notes">
                  <div className="inbox-list-heading"><b>Private team notes</b><span>{notes.length}</span></div>
                  {notes.length === 0 ? <p className="inbox-empty">No internal notes yet. Notes are visible only to workspace teammates.</p> : notes.map((note) => (
                    <article key={note.id} className="inbox-internal-note">
                      <p>{note.content}</p>
                      <small>{note.author_name || "Team member"} · {new Date(note.created_at).toLocaleString()}</small>
                    </article>
                  ))}
                  <form className="inbox-note-composer" onSubmit={addInternalNote}>
                    <textarea value={noteDraft} onChange={(event) => setNoteDraft(event.target.value)} placeholder="Add a private note for your team…" rows={2} maxLength={4000} disabled={sending}/>
                    <button className="secondary-button" disabled={sending || !noteDraft.trim()}>{sending ? "Saving…" : "Add internal note"}</button>
                  </form>
                </section>
                <form className="inbox-composer" onSubmit={sendMessage}>
                  <textarea value={draft} onChange={(event) => setDraft(event.target.value)} placeholder="Write a reply…" rows={2} maxLength={4096} disabled={sending || !["whatsapp","webchat","instagram","email"].includes(selected.channel || "")}/>
                  <div><small>{selected.channel === "whatsapp" ? "Sent from the connected WhatsApp Business number." : selected.channel === "webchat" ? "Reply appears in the visitor’s website chat and hands the conversation to your team." : selected.channel === "instagram" ? "Sent from the connected Instagram professional account. Meta’s messaging window and permissions apply." : selected.channel === "email" ? "Sent from your platform-managed verified email address." : "Outbound replies are not enabled for this channel yet."}</small><button className="primary-button" disabled={sending || !draft.trim() || !["whatsapp","webchat","instagram","email"].includes(selected.channel || "")}>{sending ? "Sending…" : "Send reply ↗"}</button></div>
                </form>
              </>}
            </div>
          </section>
        </div>
      </section>
    </main>
  );
}
