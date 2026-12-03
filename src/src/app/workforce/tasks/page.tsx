"use client";

import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";

type Task = {
  id: string; title: string; description: string | null; priority: string;
  status: string; due_at: string | null; created_at: string; completed_at: string | null;
  assigned_user_id: string | null; assigned_user_name: string | null; assigned_user_email: string | null;
};

const statusOptions = [
  { value: "open", label: "Open" }, { value: "in_progress", label: "In progress" },
  { value: "waiting", label: "Waiting" }, { value: "completed", label: "Completed" },
  { value: "cancelled", label: "Cancelled" },
];

export default function TasksPage() {
  const [tasks, setTasks] = useState<Task[]>([]);
  const [members, setMembers] = useState<Array<{ user_id: string; full_name: string | null; email: string }>>([]);
  const [filter, setFilter] = useState("active");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [updatingTaskId, setUpdatingTaskId] = useState<string | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [form, setForm] = useState({ title: "", description: "", priority: "normal", due_at: "", assigned_user_id: "" });

  const refresh = useCallback(async () => {
    const response = await fetch("/api/tasks", { cache: "no-store" });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "Could not load tasks.");
    setTasks(data.tasks || []);
    setMembers(data.members || []);
  }, []);

  useEffect(() => {
    setLoading(true);
    void refresh().catch((cause) => setError(cause instanceof Error ? cause.message : "Could not load tasks."))
      .finally(() => setLoading(false));
  }, [refresh]);

  const visible = useMemo(() => tasks.filter((task) => {
    if (filter === "active") return !["completed","cancelled"].includes(task.status);
    if (filter === "completed") return task.status === "completed";
    if (filter === "all") return true;
    return task.priority === filter;
  }), [tasks,filter]);
  const activeCount = tasks.filter((task) => !["completed","cancelled"].includes(task.status)).length;
  const overdueCount = tasks.filter((task) => task.due_at && new Date(task.due_at).getTime() < Date.now() && !["completed","cancelled"].includes(task.status)).length;
  const completedCount = tasks.filter((task) => task.status === "completed").length;

  async function createTask(event: FormEvent) {
    event.preventDefault(); setSaving(true); setError(""); setNotice("");
    try {
      const response = await fetch("/api/tasks", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...form, due_at: form.due_at ? new Date(form.due_at).toISOString() : null, assigned_user_id: form.assigned_user_id || null }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not create task.");
      setTasks((current) => [data.task, ...current]);
      setForm({ title: "", description: "", priority: "normal", due_at: "", assigned_user_id: "" });
      setShowForm(false); setNotice("Task created.");
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Could not create task."); }
    finally { setSaving(false); }
  }

  async function updateAssignee(task: Task, assigned_user_id: string) {
    setUpdatingTaskId(task.id); setError(""); setNotice("");
    try {
      const response = await fetch("/api/tasks/" + encodeURIComponent(task.id), {
        method: "PATCH", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ assigned_user_id: assigned_user_id || null }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not assign task.");
      setTasks((current) => current.map((item) => item.id === task.id ? data.task : item));
      setNotice("Task assignment updated.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not assign task.");
    } finally { setUpdatingTaskId(null); }
  }

  async function updateStatus(task: Task, status: string) {
    setUpdatingTaskId(task.id); setError(""); setNotice("");
    try {
      const response = await fetch("/api/tasks/" + encodeURIComponent(task.id), {
        method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ status }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not update task.");
      setTasks((current) => current.map((item) => item.id === task.id ? data.task : item));
      setNotice("Task updated.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not update task.");
    } finally { setUpdatingTaskId(null); }
  }

  return (
    <main className="app-shell">
      <aside className="sidebar">
        <a className="brand" href="/workforce"><span className="brand-mark">W</span><span>workforce<span className="brand-dot">.</span></span></a>
        <div className="workspace-switch"><span className="workspace-avatar">W</span><span><b>Workspace</b><small>Operations</small></span><span className="chevron">⌄</span></div>
        <div className="nav-label">WORKSPACE</div>
        <nav className="side-nav">
          <a href="/workforce"><span>▦</span> Overview</a><a href="/workforce#employees"><span>◈</span> AI employees</a>
          <a href="/workforce/inbox"><span>▤</span> Inbox</a><a href="/workforce/live-chat"><span>▣</span> Live Chat</a>
          <a href="/workforce/calendar"><span>▦</span> Calendar</a><a className="active" href="/workforce/tasks"><span>☑</span> Tasks</a>
          <a href="/workforce/handoffs"><span>↗</span> Human handoffs</a><a href="/workforce/crm"><span>◫</span> CRM & records</a>
          <a href="/workforce/inventory"><span>▣</span> Inventory</a><a href="/workforce/automations"><span>⌘</span> Automations</a>
          <a href="/workforce/voice"><span>◖</span> Voice calls</a><a href="/workforce/reports"><span>▥</span> Reports</a>
          <a href="/workforce/integrations"><span>◉</span> Integrations</a>
        </nav>
        <div className="sidebar-bottom"><div className="nav-label">SETTINGS</div><a href="/workforce/settings" className="side-link">⚙ Settings</a></div>
      </aside>
      <section className="main-panel">
        <header className="topbar"><div className="breadcrumb">Workspace <span>/</span> Tasks</div><div className="top-actions"><span className="live-status"><i/> Operations</span></div></header>
        <div className="page-content tasks-page">
          <div className="page-heading"><div><div className="eyebrow">BUSINESS OPERATIONS</div><h1>Tasks</h1><p>Keep team work, follow-ups and AI-generated actions in one place.</p></div><button className="primary-button" onClick={() => setShowForm((value) => !value)}>{showForm ? "Close form" : "＋ New task"}</button></div>
          {error && <div className="notice" role="alert">{error}</div>}{notice && <div className="inventory-notice" role="status">{notice}</div>}
          <div className="metric-grid tasks-metrics">
            <article className="metric-card"><div className="metric-top"><span>Active tasks</span><span className="metric-icon">☑</span></div><strong>{loading ? "—" : activeCount}</strong><small>Open, in progress or waiting</small></article>
            <article className="metric-card"><div className="metric-top"><span>Overdue</span><span className="metric-icon">◷</span></div><strong>{loading ? "—" : overdueCount}</strong><small>Past due and not completed</small></article>
            <article className="metric-card"><div className="metric-top"><span>Completed</span><span className="metric-icon">✓</span></div><strong>{loading ? "—" : completedCount}</strong><small>Finished tasks</small></article>
          </div>
          {showForm && <section className="panel-card tasks-form-card"><div className="section-head"><div><h2>Create a task</h2><p>Tasks created by workflows and AI employees appear here too.</p></div></div>
            <form className="tasks-form" onSubmit={createTask}>
              <label>Task title<input value={form.title} onChange={(event) => setForm((current) => ({ ...current, title: event.target.value }))} maxLength={160} minLength={2} required placeholder="Follow up with the customer"/></label>
              <label>Priority<select value={form.priority} onChange={(event) => setForm((current) => ({ ...current, priority: event.target.value }))}><option value="low">Low</option><option value="normal">Normal</option><option value="high">High</option><option value="urgent">Urgent</option></select></label>
              <label>Due date<input type="datetime-local" value={form.due_at} onChange={(event) => setForm((current) => ({ ...current, due_at: event.target.value }))}/></label>
              <label>Assign to<select value={form.assigned_user_id} onChange={(event) => setForm((current) => ({ ...current, assigned_user_id: event.target.value }))}><option value="">Unassigned</option>{members.map((member) => <option key={member.user_id} value={member.user_id}>{member.full_name || member.email}</option>)}</select></label>
              <label className="tasks-description">Description<textarea value={form.description} onChange={(event) => setForm((current) => ({ ...current, description: event.target.value }))} maxLength={4000} rows={3}/></label>
              <div className="tasks-form-actions"><button className="primary-button" disabled={saving}>{saving ? "Saving…" : "Create task"}</button><button type="button" className="secondary-button" onClick={() => setShowForm(false)}>Cancel</button></div>
            </form>
          </section>}
          <section className="panel-card tasks-list-card">
            <div className="section-head tasks-list-head"><div><h2>Task list</h2><p>{visible.length} task{visible.length === 1 ? "" : "s"}</p></div>
              <div className="tasks-filters"><select aria-label="Filter tasks" value={filter} onChange={(event) => setFilter(event.target.value)}><option value="active">Active</option><option value="completed">Completed</option><option value="all">All tasks</option><option value="urgent">Urgent priority</option><option value="high">High priority</option></select></div>
            </div>
            {loading ? <div className="muted-empty">Loading tasks…</div> : visible.length === 0 ? <div className="muted-empty">No tasks in this view. Create one or let an AI workflow add an action.</div> : <div className="tasks-list">
              {visible.map((task) => {
                const overdue = task.due_at && new Date(task.due_at).getTime() < Date.now() && !["completed","cancelled"].includes(task.status);
                return <article className="task-row" key={task.id}>
                  <div className="task-main"><strong>{task.title}</strong>{task.description && <p>{task.description}</p>}<div className="task-meta"><span className={"task-priority priority-" + task.priority}>{task.priority}</span>{task.due_at && <time className={overdue ? "task-overdue" : ""}>{overdue ? "Overdue · " : "Due · "}{new Date(task.due_at).toLocaleString()}</time>}<small>Created {new Date(task.created_at).toLocaleDateString()}</small><small>Assigned to {task.assigned_user_name || task.assigned_user_email || "No one"}</small></div></div>
                  <div className="task-row-controls"><select aria-label={"Assignee for " + task.title} value={task.assigned_user_id || ""} disabled={updatingTaskId === task.id} onChange={(event) => void updateAssignee(task,event.target.value)}><option value="">Unassigned</option>{members.map((member) => <option key={member.user_id} value={member.user_id}>{member.full_name || member.email}</option>)}</select><select aria-label={"Status for " + task.title} value={task.status} disabled={updatingTaskId === task.id} onChange={(event) => void updateStatus(task,event.target.value)}>{statusOptions.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}</select></div>
                </article>;
              })}
            </div>}
          </section>
        </div>
      </section>
    </main>
  );
}
