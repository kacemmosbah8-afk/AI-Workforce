"use client";

import { useEffect, useState } from "react";
import { useParams } from "next/navigation";

type Result = { id: string; scenario_id: string; status: string; language: string; customer_message: string; employee_reply: string | null; evaluation: { score?: number; summary?: string; strengths?: string[]; issues?: string[] }; score: number | null; passed: boolean | null; error_code: string | null; metrics: Record<string, unknown>; retrieved_sources: Array<{ title: string; chunk_index: number }> };
type Data = { run: { id: string; status: string; run_type: string; candidate_version_number: number; baseline_version_number: number | null; average_score: number | null; total_count: number; passed_count: number; failed_count: number; blocked_count: number; created_at: string; finished_at: string | null }; results: Result[] };

export default function EmployeeTestRunPage() {
  const params = useParams<{ id: string; runId: string }>();
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    let active = true;
    fetch(`/api/agents/${encodeURIComponent(params.id)}/test-runs/${encodeURIComponent(params.runId)}`, { cache: "no-store" })
      .then(async response => { const json = await response.json(); if (!response.ok) throw new Error(json.error || "Could not load test evidence"); return json as Data; })
      .then(value => { if (active) setData(value); })
      .catch(reason => { if (active) setError(reason instanceof Error ? reason.message : "Could not load test evidence"); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [params.id, params.runId]);

  return <main className="run-page">
    <div className="run-wrap">
      <a href={`/workforce/agents/${encodeURIComponent(params.id)}`} className="run-back">← Back to employee</a>
      <div className="run-heading"><div><span>EMPLOYEE QUALITY / EVIDENCE</span><h1>Test run details</h1></div>{data && <strong className={"run-status " + data.run.status}>{data.run.status}</strong>}</div>
      {loading ? <p>Loading test evidence…</p> : error ? <div className="run-error">{error}</div> : data && <>
        <section className="run-summary">
          <div><small>Version tested</small><b>v{data.run.candidate_version_number}</b></div>
          <div><small>Average score</small><b>{data.run.average_score === null ? "—" : Math.round(Number(data.run.average_score)) + "/100"}</b></div>
          <div><small>Passed</small><b>{data.run.passed_count}</b></div>
          <div><small>Failed</small><b>{data.run.failed_count}</b></div>
          <div><small>Blocked</small><b>{data.run.blocked_count}</b></div>
          <div><small>Started</small><b>{new Date(data.run.created_at).toLocaleString()}</b></div>
        </section>
        {data.results.map(result => <article className="run-result" key={result.id}>
          <div className="run-result-head"><div><span>{result.scenario_id}</span><h2>{result.language === "ar" ? "اختبار باللغة العربية" : "Customer scenario"}</h2></div><strong className={"run-status " + result.status}>{result.score === null ? result.status : result.score + "/100"}</strong></div>
          <div className="run-message"><small>CUSTOMER</small><p dir={result.language === "ar" ? "rtl" : "auto"}>{result.customer_message}</p></div>
          {result.employee_reply && <div className="run-message reply"><small>AI EMPLOYEE</small><p dir={result.language === "ar" ? "rtl" : "auto"}>{result.employee_reply}</p></div>}
          {result.evaluation?.summary && <p className="run-summary-text">{result.evaluation.summary}</p>}
          {result.evaluation?.strengths?.length ? <div><b>Strengths</b><ul>{result.evaluation.strengths.map((x,i)=><li key={i}>{x}</li>)}</ul></div> : null}
          {result.evaluation?.issues?.length ? <div><b>Issues</b><ul>{result.evaluation.issues.map((x,i)=><li key={i}>{x}</li>)}</ul></div> : null}
          {result.retrieved_sources?.length > 0 && <div><b>Knowledge sources</b><ul>{result.retrieved_sources.map((x,i)=><li key={i}>{x.title} · passage {x.chunk_index+1}</li>)}</ul></div>}
          {result.error_code && <p className="run-error-code">Blocked: {result.error_code}</p>}
        </article>)}
      </>}
    </div>
    <style jsx>{`
      .run-page{min-height:100vh;background:#f5f7f8;padding:40px 20px;color:#263640}.run-wrap{max-width:980px;margin:0 auto}.run-back{font-size:12px;color:#62747c;text-decoration:none}.run-heading{display:flex;justify-content:space-between;align-items:center;margin:26px 0}.run-heading span,.run-result-head span{font-size:10px;letter-spacing:.1em;color:#829198}.run-heading h1{font-size:30px;margin:7px 0}.run-status{font-size:10px;text-transform:uppercase;border-radius:7px;padding:7px 10px;background:#eef1f3;color:#5c6a72}.run-status.passed{background:#e7f4ed;color:#26785b}.run-status.failed{background:#fff0ed;color:#a14e43}.run-status.blocked{background:#fff4e4;color:#95621d}.run-summary{display:grid;grid-template-columns:repeat(6,1fr);gap:10px;margin-bottom:20px}.run-summary>div,.run-result{background:#fff;border:1px solid #e7ecee;border-radius:12px;padding:16px}.run-summary small,.run-summary b{display:block}.run-summary small{font-size:10px;color:#829198}.run-summary b{font-size:15px;margin-top:7px}.run-result{margin:14px 0}.run-result-head{display:flex;justify-content:space-between;align-items:center}.run-result h2{font-size:17px;margin:5px 0 10px}.run-message{padding:12px;background:#f6f8f9;border-radius:8px;margin:9px 0}.run-message.reply{background:#eff7f3}.run-message small{font-size:9px;letter-spacing:.1em;color:#819098}.run-message p{white-space:pre-wrap;font-size:13px;line-height:1.7}.run-summary-text{font-size:13px;line-height:1.6}.run-result ul{font-size:12px;line-height:1.7}.run-error,.run-error-code{color:#a34c42;background:#fff1ee;padding:12px;border-radius:8px}@media(max-width:680px){.run-summary{grid-template-columns:repeat(2,1fr)}.run-heading h1{font-size:24px}}
    `}</style>
  </main>;
}
