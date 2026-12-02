"use client";

import WorkspaceIdentity from "@/components/workspace-identity";

import { useCallback, useEffect, useState, type FormEvent } from "react";

export default function AutomationsPage() {
  const [data, setData] = useState<any>({ workflows: [], runs: [] });
  const [loading, setLoading] = useState(true);
  const [showBuilder, setShowBuilder] = useState(false);
  const [name, setName] = useState("New business workflow");
  const [description, setDescription] = useState("");
  const [triggerType, setTriggerType] = useState("manual");
  const [eventType, setEventType] = useState("order.created");
  const [scheduleFrequency, setScheduleFrequency] = useState("daily");
  const [scheduleStartAt, setScheduleStartAt] = useState("");
  const [scheduleTimezone, setScheduleTimezone] = useState("UTC");
  const [actionSteps, setActionSteps] = useState<Array<{ id: number; type: "create_task" | "create_appointment"; title: string; priority: string; customer_name: string; customer_phone: string; service_name: string; starts_at: string; ends_at: string; timezone: string }>>([{ id: 1, type: "create_task", title: "Follow up with the customer", priority: "normal", customer_name: "", customer_phone: "", service_name: "", starts_at: "", ends_at: "", timezone: "UTC" }]);
  const nextActionId = actionSteps.length ? Math.max(...actionSteps.map((step) => step.id)) + 1 : 1;
  const [enabled, setEnabled] = useState(false);
  const [saving, setSaving] = useState(false);
  const [running, setRunning] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const refresh = useCallback(async () => {
    const response = await fetch("/api/workflows", { cache: "no-store" });
    if (response.status === 401) { window.location.href = "/auth/sign-in"; return; }
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || "Could not load automations.");
    setData(result);
  }, []);

  useEffect(() => {
    try { setScheduleTimezone(Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC"); } catch { /* UTC fallback */ }
    void refresh().catch((cause) => setError(cause.message || "Could not load automations."))
      .finally(() => setLoading(false));
  }, [refresh]);

  async function createWorkflow(event: FormEvent) {
    event.preventDefault(); setSaving(true); setError(""); setNotice("");
    try {
      const response = await fetch("/api/workflows", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name, description, trigger_type: triggerType, enabled,
          ...(triggerType === "scheduled" ? { schedule_frequency: scheduleFrequency, schedule_start_at: new Date(scheduleStartAt).toISOString(), schedule_timezone: scheduleTimezone } : {}),
          ...(triggerType === "event" ? { event_type: eventType } : {}),
          definition: { steps: actionSteps.map((step) => step.type === "create_task" ? ({ type: "create_task", title: step.title, priority: step.priority }) : ({ type: "create_appointment", customer_name: step.customer_name, customer_phone: step.customer_phone, service_name: step.service_name, starts_at: new Date(step.starts_at).toISOString(), ends_at: new Date(step.ends_at).toISOString(), timezone: step.timezone })) },
        }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Could not create automation.");
      setShowBuilder(false); setNotice(triggerType === "scheduled" ? "Scheduled automation saved. It will run at its next scheduled time." : triggerType === "event" ? "Event automation saved. It will run when the selected business event occurs." : "Automation saved. It is ready for a manual test run.");
      await refresh();
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Could not create automation."); }
    finally { setSaving(false); }
  }

  async function toggleWorkflow(id: string, value: boolean) {
    setError(""); setNotice("");
    const response = await fetch("/api/workflows/" + encodeURIComponent(id), {
      method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ enabled: value }),
    });
    const result = await response.json();
    if (!response.ok) { setError(result.error || "Could not update automation."); return; }
    setNotice(value ? "Automation enabled." : "Automation paused."); await refresh();
  }

  async function runWorkflow(id: string) {
    setRunning(id); setError(""); setNotice("");
    try {
      const response = await fetch("/api/workflows/" + encodeURIComponent(id) + "/run", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ source: "workspace_manual_run" }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Workflow run failed.");
      setNotice(result.status === "completed" ? "Workflow completed successfully." : "Workflow execution finished with an error.");
      await refresh();
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Workflow run failed."); }
    finally { setRunning(null); }
  }

  async function deleteWorkflow(id: string) {
    if (!window.confirm("Pause this automation? Its definition and execution history will be preserved.")) return;
    const response = await fetch("/api/workflows/" + encodeURIComponent(id), { method: "DELETE" });
    const result = await response.json();
    if (!response.ok) { setError(result.error || "Could not delete automation."); return; }
    setNotice("Automation paused. Its execution history is preserved."); await refresh();
  }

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
          <a href="/workforce/crm"><span>◫</span> CRM & records</a><a href="/workforce/inventory"><span>▣</span> Inventory</a>
          <a href="/workforce#employees"><span>◈</span> AI employees</a>
          <a className="active" href="/workforce/automations"><span>⌘</span> Automations</a>
          <a href="/workforce/reports"><span>▥</span> Reports</a>
          <a href="/whatsapp"><span>◉</span> Channels</a>
        </nav>
      </aside>
      <section className="main-panel">
        <header className="topbar"><div className="breadcrumb"><a href="/workforce">Workspace</a> <span>/</span> Automations</div><div className="top-actions"><span className="live-status"><i/> Workflow engine</span></div></header>
        <div className="page-content">
          <div className="page-heading"><div><div className="eyebrow">PROCESS ORCHESTRATION</div><h1>Automations</h1><p>Turn repeatable business actions into reliable workflows.</p></div><button className="primary-button" onClick={() => setShowBuilder((value) => !value)}>＋ Create workflow</button></div>
          {error && <div className="notice compact" role="alert">{error}</div>}
          {notice && <div className="notice compact" role="status">{notice}</div>}
          {showBuilder && <form className="automation-builder" onSubmit={createWorkflow}>
            <div className="automation-builder-heading"><div><span className="eyebrow">WORKFLOW BUILDER</span><h2>New automation</h2><p>Choose what starts this workflow, then define the business action to run.</p></div><span className="automation-step-number">01</span></div>
            <label>Workflow name<input value={name} onChange={(event) => setName(event.target.value)} maxLength={120} required/></label>
            <label>Description<input value={description} onChange={(event) => setDescription(event.target.value)} maxLength={1000} placeholder="What should this workflow accomplish?"/></label>
            <label>Trigger type<select value={triggerType} onChange={(event) => setTriggerType(event.target.value)}><option value="manual">Manual run</option><option value="scheduled">Recurring schedule</option><option value="event">Business event</option></select></label>
            {triggerType === "event" && <label>When this happens<select value={eventType} onChange={(event) => setEventType(event.target.value)}><option value="order.created">A new order is created</option><option value="appointment.created">A new appointment is booked</option><option value="contact.created">A new contact is added</option><option value="order.updated">An order is updated</option><option value="appointment.updated">An appointment is updated</option><option value="contact.updated">A contact is updated</option><option value="inventory.low_stock">A product reaches low stock</option></select></label> }
            {triggerType === "scheduled" && <div className="automation-schedule-fields">
              <label>Repeat<select value={scheduleFrequency} onChange={(event) => setScheduleFrequency(event.target.value)}><option value="hourly">Every hour</option><option value="daily">Every day</option><option value="weekly">Every week</option></select></label>
              <label>First run<input type="datetime-local" value={scheduleStartAt} onChange={(event) => setScheduleStartAt(event.target.value)} required/></label>
              <small>Times are interpreted in {scheduleTimezone}. The first run must be at least one minute in the future.</small>
            </div>}
            <div className="automation-flow">
              <div className="automation-node trigger"><span>TRIGGER</span><b>{triggerType === "scheduled" ? "Recurring schedule" : triggerType === "event" ? "Business event" : "Manual run"}</b><small>{triggerType === "scheduled" ? scheduleFrequency + " · " + scheduleTimezone : triggerType === "event" ? eventType : "Started by a workspace member"}</small></div>
              {actionSteps.map((step, index) => <div className="automation-action-group" key={step.id}>
                <span className="automation-connector">↓</span>
                <div className="automation-node action">
                  <span>ACTION {String(index + 1).padStart(2, "0")}</span><b>{step.type === "create_task" ? "Create a task" : "Book an appointment"}</b>
                  {step.type === "create_task" ? <>
                    <input aria-label={`Task ${index + 1} title`} value={step.title} onChange={(event) => setActionSteps((current) => current.map((item) => item.id === step.id ? { ...item, title: event.target.value } : item))} maxLength={160} required/>
                    <select aria-label={`Task ${index + 1} priority`} value={step.priority} onChange={(event) => setActionSteps((current) => current.map((item) => item.id === step.id ? { ...item, priority: event.target.value } : item))}><option value="low">Low priority</option><option value="normal">Normal priority</option><option value="high">High priority</option><option value="urgent">Urgent</option></select>
                  </> : <div className="automation-schedule-fields">
                    <input aria-label="Customer name" placeholder="Customer name" value={step.customer_name} onChange={(event) => setActionSteps((current) => current.map((item) => item.id === step.id ? { ...item, customer_name: event.target.value } : item))} maxLength={120} required/>
                    <input aria-label="Customer phone" placeholder="Customer phone (optional)" value={step.customer_phone} onChange={(event) => setActionSteps((current) => current.map((item) => item.id === step.id ? { ...item, customer_phone: event.target.value } : item))} maxLength={24}/>
                    <input aria-label="Service name" placeholder="Service name" value={step.service_name} onChange={(event) => setActionSteps((current) => current.map((item) => item.id === step.id ? { ...item, service_name: event.target.value } : item))} maxLength={160} required/>
                    <label>Starts at<input aria-label="Appointment starts at" type="datetime-local" value={step.starts_at} onChange={(event) => setActionSteps((current) => current.map((item) => item.id === step.id ? { ...item, starts_at: event.target.value } : item))} required/></label>
                    <label>Ends at<input aria-label="Appointment ends at" type="datetime-local" value={step.ends_at} onChange={(event) => setActionSteps((current) => current.map((item) => item.id === step.id ? { ...item, ends_at: event.target.value } : item))} required/></label>
                    <input aria-label="Appointment timezone" placeholder="Timezone (e.g. Africa/Algiers)" value={step.timezone} onChange={(event) => setActionSteps((current) => current.map((item) => item.id === step.id ? { ...item, timezone: event.target.value } : item))} maxLength={80}/>
                  </div>}
                  {actionSteps.length > 1 && <button type="button" className="cancel-button" onClick={() => setActionSteps((current) => current.filter((item) => item.id !== step.id))}>Remove action</button>}
                </div>
              </div>)}
              <div className="automation-builder-actions"><button type="button" className="secondary-button" disabled={actionSteps.length >= 10} onClick={() => setActionSteps((current) => [...current, { id: nextActionId, type: "create_task", title: "", priority: "normal", customer_name: "", customer_phone: "", service_name: "", starts_at: "", ends_at: "", timezone: scheduleTimezone }])}>＋ Add task</button><button type="button" className="secondary-button" disabled={actionSteps.length >= 10} onClick={() => setActionSteps((current) => [...current, { id: nextActionId, type: "create_appointment", title: "", priority: "normal", customer_name: "", customer_phone: "", service_name: "", starts_at: "", ends_at: "", timezone: scheduleTimezone }])}>＋ Add appointment</button><small>{actionSteps.length}/10 actions</small></div>
            </div>
            <label className="automation-enable"><input type="checkbox" checked={enabled} onChange={(event) => setEnabled(event.target.checked)}/> Enable workflow after saving</label>
            <div className="automation-builder-actions"><button className="primary-button" disabled={saving}>{saving ? "Saving…" : "Save workflow"}</button><button type="button" className="cancel-button" onClick={() => setShowBuilder(false)}>Cancel</button></div>
          </form>}
          <section className="panel-card automation-list-card">
            <div className="section-head"><div><h2>Your workflows</h2><p>Workspace automations and their current state.</p></div><span className="crm-count">{data.workflows?.length || 0}</span></div>
            {loading ? <p className="loading-line">Loading workflows…</p> : !data.workflows?.length ? <div className="muted-empty"><span>⌘</span><p>No workflows yet. Create a manual workflow to automate a repeatable task.</p></div> :
              data.workflows.map((workflow: any) => <article className="automation-row" key={workflow.id}>
                <div className="automation-row-icon">⌘</div>
                <div className="automation-row-copy"><strong>{workflow.name}</strong><small>{workflow.description || "No description"} · {workflow.trigger_type === "scheduled" ? `${workflow.schedule_frequency} · ${workflow.schedule_timezone}` : workflow.trigger_type === "event" ? `event · ${workflow.event_type}` : "manual trigger"} · {(workflow.definition?.steps || []).length} action(s)</small><em>{workflow.next_run_at ? `Next run ${new Date(workflow.next_run_at).toLocaleString()}` : `Created ${new Date(workflow.created_at).toLocaleDateString()}`}</em></div>
                <label className="automation-toggle"><input type="checkbox" checked={workflow.enabled} onChange={(event) => void toggleWorkflow(workflow.id,event.target.checked)}/><span>{workflow.enabled ? "Enabled" : "Paused"}</span></label>
                <button className="secondary-button" disabled={!workflow.enabled || running === workflow.id} onClick={() => void runWorkflow(workflow.id)}>{running === workflow.id ? "Running…" : "Run now"}</button>
                <button className="cancel-button" onClick={() => void deleteWorkflow(workflow.id)}>Pause</button>
              </article>)
            }
          </section>
          <section className="panel-card automation-list-card">
            <div className="section-head"><div><h2>Execution history</h2><p>Latest workflow runs and outcomes.</p></div></div>
            {!data.runs?.length ? <div className="muted-empty"><span>◷</span><p>Workflow execution history will appear after the first run.</p></div> :
              <div className="table-scroll"><table><thead><tr><th>WORKFLOW</th><th>STATUS</th><th>STARTED</th><th>FINISHED</th></tr></thead><tbody>{data.runs.map((run: any) => <tr key={run.id}><td><b>{run.workflow_name || String(run.workflow_id).slice(0,8)}</b></td><td>{run.status}</td><td>{run.started_at ? new Date(run.started_at).toLocaleString() : "—"}</td><td>{run.finished_at ? new Date(run.finished_at).toLocaleString() : "—"}</td></tr>)}</tbody></table></div>}
          </section>
        </div>
      </section>
    </main>
  );
}
