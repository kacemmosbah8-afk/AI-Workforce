"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";

type Conversation = {
  id: string;
  contact_name?: string;
  phone?: string;
  agent_name?: string;
  channel?: string;
  status?: string;
  last_message?: string;
};

export default function InboxPage() {
  const [items, setItems] = useState<Conversation[]>([]);
  const [selected, setSelected] = useState<Conversation | null>(null);
  const [messages, setMessages] = useState<any[]>([]);
  const [draft, setDraft] = useState("");
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const loadConversations = useCallback(async () => {
    const response = await fetch("/api/conversations", { cache: "no-store" });
    if (response.status === 401) { window.location.href = "/auth/sign-in"; return; }
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "Could not load conversations.");
    const next: Conversation[] = data.conversations || [];
    setItems(next);
    setSelected((current) => next.find((item) => item.id === current?.id) || current || next[0] || null);
  }, []);

  const loadMessages = useCallback(async (conversationId: string) => {
    const response = await fetch("/api/conversations/" + encodeURIComponent(conversationId) + "/messages", { cache: "no-store" });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "Could not load messages.");
    setMessages(data.messages || []);
  }, []);

  useEffect(() => {
    let active = true;
    void loadConversations().catch((cause) => { if (active) setError(cause.message || "Could not load conversations."); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [loadConversations]);

  useEffect(() => {
    if (!selected?.id) { setMessages([]); return; }
    let active = true;
    void loadMessages(selected.id).catch((cause) => { if (active) setError(cause.message || "Could not load messages."); });
    const refresh = window.setInterval(() => {
      void loadMessages(selected.id).catch(() => undefined);
    }, 8000);
    return () => { active = false; window.clearInterval(refresh); };
  }, [selected?.id, loadMessages]);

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
      setNotice(data.message?.status === "sent" ? "Message sent." : data.message?.status === "failed" ? "Message could not be delivered. Check the WhatsApp connection and plan limits." : "Message queued. Delivery status will update when Meta responds.");
      await loadConversations();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not send message.");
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
        <div className="workspace-switch"><span className="workspace-avatar">W</span><span><b>Workspace</b><small>Shared team inbox</small></span></div>
        <div className="nav-label">WORKSPACE</div>
        <nav className="side-nav">
          <a href="/workforce"><span>▦</span> Overview</a>
          <a className="active" href="/workforce/inbox"><span>▤</span> Inbox</a>
          <a href="/workforce#employees"><span>◈</span> AI employees</a>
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
              {loading ? <p className="inbox-empty">Loading conversations…</p> : items.length === 0 ? <p className="inbox-empty">No conversations yet. Connect WhatsApp to start receiving customer messages.</p> :
                items.map((item) => (
                  <button type="button" key={item.id} className={"inbox-conversation " + (selected?.id === item.id ? "selected" : "")} onClick={() => setSelected(item)}>
                    <span className="inbox-contact-avatar">{(item.contact_name || item.phone || "C").slice(0,1).toUpperCase()}</span>
                    <span className="inbox-conversation-copy"><strong>{item.contact_name || item.phone || "Customer"}</strong><small>{item.last_message || "No messages yet"}</small><em>{item.agent_name || "Unassigned"} · {item.channel || "Channel"}</em></span>
                    <span className={"inbox-status " + (item.status || "open")}>{item.status || "open"}</span>
                  </button>
                ))
              }
            </div>
            <div className="inbox-thread-panel">
              {!selected ? <div className="inbox-thread-empty"><span>▤</span><h3>Select a conversation</h3><p>Customer messages and replies will appear here.</p></div> : <>
                <div className="inbox-thread-header"><div><strong>{selected.contact_name || selected.phone || "Customer"}</strong><small>{selected.phone || "WhatsApp contact"} · {selected.agent_name || "AI employee"}</small></div><button className="secondary-button" disabled={sending || selected.status === "handed_off"} onClick={handoff}>↗ Hand off</button></div>
                <div className="inbox-messages">
                  {messages.length === 0 ? <p className="inbox-empty">No messages in this conversation.</p> : messages.map((message) => (
                    <div key={message.id} className={"inbox-message " + (message.direction === "outbound" ? "outbound" : "inbound")}>
                      <span>{message.content}</span>
                      <small>{message.sender_type} · {new Date(message.created_at).toLocaleString()} · {message.status}</small>
                    </div>
                  ))}
                </div>
                <form className="inbox-composer" onSubmit={sendMessage}>
                  <textarea value={draft} onChange={(event) => setDraft(event.target.value)} placeholder="Write a reply…" rows={2} maxLength={4096} disabled={sending}/>
                  <div><small>Replies are sent from the connected business number.</small><button className="primary-button" disabled={sending || !draft.trim()}>{sending ? "Sending…" : "Send reply ↗"}</button></div>
                </form>
              </>}
            </div>
          </section>
        </div>
      </section>
    </main>
  );
}
