"use client";

import { useEffect, useState } from "react";
import WorkspaceIdentity from "@/components/workspace-identity";

type Step = { intent: string; agentId: string; sequence: number };
type Result = {
  sequence: number;
  intent: string;
  agent_id: string;
  status: "completed" | "failed" | "timed_out";
  duration_ms: number;
  summary?: string;
  error_code?: string;
};
type Run = {
  id: string;
  status: "running" | "completed" | "partial" | "failed";
  plan: { steps?: Step[]; maxSteps?: number };
  results: Result[];
  started_at: string;
  completed_at: string | null;
  supervisor_name: string;
};
type Payload = { runs: Run[]; next_cursor: string | null };

export default function OrchestrationPage() {
  const [runs, setRuns] = useState<Run[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [cursor, setCursor] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);

  async function load(before?: string) {
    const response = await fetch("/api/orchestration/runs?limit=25" + (before ? "&before=" + encodeURIComponent(before) : ""), { cache: "no-store" });
    const data = await response.json() as Payload & { error?: string };
    if (response.status === 401) { window.location.href = "/auth/sign-in"; return; }
    if (!response.ok) throw new Error(data.error || "Could not load orchestration history.");
    setRuns((current) => before ? [...current, ...data.runs] : data.runs);
    setCursor(data.next_cursor);
  }

  useEffect(() => {
    let active = true;
    fetch("/api/orchestration/runs?limit=25", { cache: "no-store" })
      .then(async (response) => {
        const data = await response.json() as Payload & { error?: string };
        if (response.status === 401) { window.location.href = "/auth/sign-in"; return null; }
        if (!response.ok) throw new Error(data.error || "Could not load orchestration history.");
        return data;
      })
      .then((data) => { if (active && data) { setRuns(data.runs); setCursor(data.next_cursor); } })
      .catch((cause) => { if (active) setError(cause instanceof Error ? cause.message : "Could not load orchestration history."); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, []);

  async function loadMore() {
    if (!cursor || loadingMore) return;
    setLoadingMore(true);
    try { await load(cursor); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "Could not load more history."); }
    finally { setLoadingMore(false); }
  }

  const date = (value: string) => new Date(value).toLocaleString();
  const statusLabel = (value: string) => value.replaceAll("_", " ");
  const stepsCount = (run: Run) => run.plan?.steps?.length || 0;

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
          <a href="/workforce/live-chat"><span>▣</span> Live Chat</a>
          <a href="/workforce/handoffs"><span>↗</span> Human handoffs</a>
          <a href="/workforce/crm"><span>◫</span> CRM & records</a>
          <a href="/workforce/automations"><span>⌘</span> Automations</a>
          <a className="active" href="/workforce/orchestration"><span>⤳</span> Orchestration</a>
          <a href="/workforce/reports"><span>▥</span> Reports</a>
          <a href="/workforce/integrations"><span>◉</span> Integrations</a>
        </nav>
        <div className="sidebar-bottom"><div className="nav-label">SETTINGS</div><a href="/workforce/team" className="side-link">♙ Team</a><a href="/workforce/settings" className="side-link">⚙ Settings</a></div>
      </aside>
      <section className="main-panel">
        <header className="topbar"><div className="breadcrumb"><a href="/workforce">Workspace</a> <span>/</span> Orchestration</div><div className="top-actions"><span className="live-status"><i/> Supervisor activity</span></div></header>
        <div className="page-content trace-content">
          <div className="page-heading"><div><div className="eyebrow">AI WORKFORCE CONTROL</div><h1>Orchestration history</h1><p>Review how the supervisor delegated compound requests and combined specialist findings.</p></div><span className="trace-count">{runs.length} runs loaded</span></div>
          {error && <div className="notice compact" role="alert">{error}</div>}
          {loading ? <div className="trace-empty">Loading orchestration history…</div> :
            runs.length === 0 ? <div className="trace-empty"><div className="empty-symbol">⤳</div><h2>No orchestration runs yet</h2><p>When a customer request needs multiple specialists, the supervisor's plan and results will appear here.</p></div> :
            <div className="trace-list">
              {runs.map((run) => <article className="trace-card" key={run.id}>
                <div className="trace-card-head">
                  <div><span className="trace-kicker">SUPERVISOR RUN</span><h2>{run.supervisor_name || "Workspace supervisor"}</h2><small>{date(run.started_at)} · {stepsCount(run)} specialist steps</small></div>
                  <span className={"trace-status " + run.status}>{statusLabel(run.status)}</span>
                </div>
                <div className="trace-steps">
                  {(run.plan?.steps || []).map((step) => {
                    const result = run.results?.find((item) => item.sequence === step.sequence);
                    return <div className="trace-step" key={step.sequence}>
                      <span className="step-number">{step.sequence}</span>
                      <div className="step-main"><b>{statusLabel(step.intent)}</b><small>Employee {step.agentId}</small>
                        {result?.summary && <p>{result.summary}</p>}
                        {result?.error_code && <p className="step-error">{result.error_code.replaceAll("_", " ")}</p>}
                      </div>
                      <div className="step-meta"><span className={"step-status " + (result?.status || "running")}>{statusLabel(result?.status || "running")}</span><small>{result ? result.duration_ms + " ms" : "In progress"}</small></div>
                    </div>;
                  })}
                </div>
                <div className="trace-card-foot"><span>{run.completed_at ? "Finished " + date(run.completed_at) : "Execution in progress"}</span><span>Trace ID · {run.id.slice(0, 8)}</span></div>
              </article>)}
            </div>}
          {cursor && !loading && <div className="load-more"><button onClick={loadMore} disabled={loadingMore}>{loadingMore ? "Loading…" : "Load older runs"}</button></div>}
        </div>
      </section>
      <style jsx>{".trace-content{max-width:1180px}.trace-count{font-size:11px;color:#71818a;border:1px solid #dfe6e9;border-radius:7px;padding:9px 12px}.trace-list{display:grid;gap:14px}.trace-card{background:#fff;border:1px solid #e4eaed;border-radius:13px;padding:20px 22px;box-shadow:0 2px 8px rgba(25,45,55,.025)}.trace-card-head{display:flex;justify-content:space-between;align-items:flex-start;gap:16px}.trace-kicker{font-size:9px;letter-spacing:.13em;color:#87969d}.trace-card h2{font-size:16px;margin:6px 0}.trace-card-head small,.trace-card-foot{font-size:10px;color:#839199}.trace-status,.step-status{font-size:9px;text-transform:uppercase;letter-spacing:.06em;padding:7px 9px;border-radius:6px;background:#f0f3f4;color:#596b73}.trace-status.completed,.step-status.completed{background:#e9f5ef;color:#267453}.trace-status.partial,.step-status.failed,.step-status.timed_out{background:#fff1e9;color:#a05a36}.trace-status.failed{background:#fff0ed;color:#a0443b}.trace-status.running,.step-status.running{background:#eef3f8;color:#526e88}.trace-steps{margin-top:16px;border-top:1px solid #edf0f1}.trace-step{display:flex;align-items:flex-start;gap:12px;padding:14px 0;border-bottom:1px solid #edf0f1}.step-number{width:23px;height:23px;border-radius:6px;background:#f0f3f4;display:grid;place-items:center;font-size:10px;color:#52636b;flex:none}.step-main{min-width:0;flex:1}.step-main b{display:block;font-size:12px;text-transform:capitalize}.step-main small{display:block;font-size:10px;color:#89969d;margin-top:3px}.step-main p{font-size:11px;line-height:1.6;color:#5d6e75;margin:8px 0 0;white-space:pre-wrap}.step-main .step-error{color:#a0443b}.step-meta{display:flex;flex-direction:column;align-items:flex-end;gap:7px;min-width:90px}.step-meta small{font-size:10px;color:#8a969c}.trace-card-foot{display:flex;justify-content:space-between;padding-top:13px}.trace-empty{background:#fff;border:1px dashed #dce4e7;border-radius:12px;padding:48px 20px;text-align:center;color:#6f8088}.trace-empty h2{font-size:17px;color:#2d414a;margin:10px 0}.trace-empty p{font-size:12px;max-width:420px;margin:0 auto;line-height:1.7}.load-more{text-align:center;padding:24px}.load-more button{background:#fff;border:1px solid #dfe6e9;border-radius:7px;padding:10px 16px;font-size:11px;color:#344952;cursor:pointer}.load-more button:disabled{opacity:.55;cursor:wait}@media(max-width:680px){.trace-card{padding:16px}.trace-card-head{align-items:flex-start}.trace-step{gap:8px}.step-meta{min-width:72px}.trace-card-foot{gap:10px;flex-direction:column}}"} </style>
    </main>
  );
}
