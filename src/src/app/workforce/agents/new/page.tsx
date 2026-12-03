"use client";

import { useEffect, useMemo, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";

async function readJsonResponse(response: Response): Promise<Record<string, any>> {
  const raw = await response.text();
  if (!raw.trim()) {
    throw new Error("The server returned an empty response (HTTP " + response.status + "). Please try again; if it persists, contact the workspace administrator.");
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new Error("The server returned an invalid response.");
    }
    return parsed as Record<string, any>;
  } catch (error) {
    if (error instanceof Error && error.message.startsWith("The server returned")) throw error;
    throw new Error("The server returned an unreadable response (HTTP " + response.status + "). Please try again.");
  }
}

type Template = {
  id: string;
  name: string;
  category: string;
  agent_type: string;
  description: string;
  recommended_channels: string[];
  outcomes: string[];
};

const categoryLabels: Record<string, string> = {
  All: "All templates",
  Revenue: "Revenue",
  "Customer experience": "Customer experience",
  Commerce: "Commerce",
  Operations: "Operations",
  Growth: "Growth",
  "Industry · Healthcare": "Healthcare",
  "Industry · Real estate": "Real estate",
  "Build your own": "Custom",
};

export default function NewAgentPage() {
  const router = useRouter();
  const [templates, setTemplates] = useState<Template[]>([]);
  const [selected, setSelected] = useState("");
  const [category, setCategory] = useState("All");
  const [name, setName] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    fetch("/api/agent-templates")
      .then(async (response) => {
        const data = await readJsonResponse(response);
        if (!response.ok) throw new Error(data.error || "Could not load templates");
        if (active) {
          setTemplates(data.templates || []);
          if (data.templates?.[0]) {
            setSelected(data.templates[0].id);
            setName(data.templates[0].name);
          }
        }
      })
      .catch((reason) => active && setError(reason instanceof Error ? reason.message : "Could not load templates"))
      .finally(() => active && setLoading(false));
    return () => { active = false; };
  }, []);

  const categories = useMemo(() => ["All", ...Array.from(new Set(templates.map((item) => item.category)))], [templates]);
  const visible = useMemo(() => category === "All" ? templates : templates.filter((item) => item.category === category), [templates, category]);
  const current = templates.find((item) => item.id === selected) || null;

  function choose(item: Template) {
    setSelected(item.id);
    setName(item.name);
    setError("");
  }

  async function create(event: FormEvent) {
    event.preventDefault();
    if (!current || name.trim().length < 2) return;
    setSaving(true);
    setError("");
    try {
      const response = await fetch("/api/agents", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ template_id: current.id, name: name.trim() }),
      });
      const data = await readJsonResponse(response);
      if (!response.ok) throw new Error(data.error || "Could not create employee");
      router.push("/workforce/agents/" + encodeURIComponent(data.agent.id));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not create employee");
      setSaving(false);
    }
  }

  return (
    <main className="template-page">
      <header className="template-topbar">
        <a href="/workforce" className="template-brand"><span className="template-brand-mark">W</span> workforce<span>.</span></a>
        <div><a href="/workforce">Workspace</a><i>/</i><b>New AI employee</b></div>
      </header>
      <div className="template-content">
        <a href="/workforce" className="template-back">← Back to workforce</a>
        <section className="template-intro">
          <div className="template-eyebrow">BUILD YOUR TEAM</div>
          <h1>Give your next employee a great start.</h1>
          <p>Choose a proven role blueprint. It comes with a focused mission, operating rules and a starting personality — all editable before activation.</p>
        </section>
        {error && <div className="template-error" role="alert">{error}</div>}
        {loading ? <div className="template-loading">Loading employee blueprints…</div> : (
          <form onSubmit={create}>
            <div className="template-layout">
              <section className="template-library">
                <div className="template-library-head"><div><h2>Employee blueprints</h2><p>{templates.length} starting points for your team</p></div><span>STEP 01 / 02</span></div>
                <div className="template-categories">
                  {categories.map((item) => <button type="button" key={item} className={category === item ? "selected" : ""} onClick={() => setCategory(item)}>{categoryLabels[item] || item}</button>)}
                </div>
                <div className="template-grid">
                  {visible.map((item, index) => (
                    <button type="button" key={item.id} className={"template-card " + (selected === item.id ? "active" : "")} onClick={() => choose(item)} aria-pressed={selected === item.id}>
                      <div className="template-card-top"><span className="template-number">{String(index + 1).padStart(2, "0")}</span><span className="template-category">{item.category}</span><span className="template-radio">{selected === item.id ? "✓" : ""}</span></div>
                      <h3>{item.name}</h3>
                      <p>{item.description}</p>
                      <div className="template-outcomes">{item.outcomes.slice(0, 3).map((outcome) => <span key={outcome}>{outcome}</span>)}</div>
                    </button>
                  ))}
                </div>
              </section>
              <aside className="template-setup">
                <div className="template-setup-label">YOUR NEW TEAMMATE</div>
                {current ? <>
                  <div className="template-preview-icon">{current.name.slice(0, 1)}</div>
                  <h2>{current.name}</h2>
                  <p className="template-preview-description">{current.description}</p>
                  <div className="template-preview-section"><b>Recommended channels</b><div className="template-chips">{current.recommended_channels.map((channel) => <span key={channel}>{channel}</span>)}</div></div>
                  <div className="template-preview-section"><b>Designed to deliver</b><ul>{current.outcomes.map((outcome) => <li key={outcome}>{outcome}</li>)}</ul></div>
                  <label className="template-name-label" htmlFor="employee-name">Employee name</label>
                  <input id="employee-name" value={name} onChange={(event) => setName(event.target.value)} minLength={2} maxLength={80} required placeholder="Name your AI employee" />
                  <div className="template-note">Created as a draft. You can review instructions, personality and model settings before activating.</div>
                  <button className="template-create" type="submit" disabled={saving || name.trim().length < 2}>{saving ? "Creating employee…" : "Create AI employee"} <span>→</span></button>
                </> : <div className="template-empty">Choose a blueprint to preview your new teammate.</div>}
              </aside>
            </div>
          </form>
        )}
      </div>
      <style jsx global>{`
        .template-page{min-height:100vh;background:#f6f7f8;color:#172329;font-family:Inter,ui-sans-serif,system-ui,sans-serif}
        .template-topbar{height:68px;background:#fff;border-bottom:1px solid #e9edef;display:flex;align-items:center;justify-content:space-between;padding:0 max(28px,calc((100vw - 1320px)/2));}
        .template-brand{display:flex;align-items:center;gap:9px;color:#16252b;text-decoration:none;font-weight:750;font-size:17px;letter-spacing:-.5px}.template-brand>span:last-child{color:#10a37f;margin-left:-9px}
        .template-brand-mark{width:29px;height:29px;border-radius:9px;background:#152c32;color:#fff;display:grid;place-items:center;font-size:14px}
        .template-topbar>div{display:flex;gap:11px;font-size:12px;color:#87949a}.template-topbar a{color:inherit;text-decoration:none}.template-topbar i{font-style:normal;color:#c2c9cc}
        .template-content{max-width:1320px;margin:0 auto;padding:34px 28px 70px}.template-back{color:#64747a;text-decoration:none;font-size:12px;font-weight:600}.template-intro{max-width:760px;margin:30px 0 34px}.template-eyebrow{font-size:10px;letter-spacing:1.7px;color:#16866f;font-weight:800}.template-intro h1{font-size:clamp(30px,4vw,43px);letter-spacing:-1.8px;line-height:1.1;margin:12px 0;color:#16272d;font-weight:750}.template-intro p{color:#718087;font-size:14px;line-height:1.7;max-width:690px;margin:0}
        .template-layout{display:grid;grid-template-columns:minmax(0,1fr) 340px;gap:22px;align-items:start}.template-library,.template-setup{background:#fff;border:1px solid #e7ecee;border-radius:15px;box-shadow:0 8px 28px rgba(25,48,54,.035)}.template-library{padding:23px}.template-library-head{display:flex;justify-content:space-between;align-items:center}.template-library-head h2{font-size:17px;margin:0 0 5px;letter-spacing:-.4px}.template-library-head p{margin:0;color:#849198;font-size:11px}.template-library-head>span{font-size:9px;letter-spacing:1px;color:#87949a;font-weight:700}
        .template-categories{display:flex;gap:7px;overflow-x:auto;padding:20px 0 16px}.template-categories button{white-space:nowrap;border:1px solid #e7ecee;background:#fff;border-radius:20px;padding:8px 12px;color:#718087;font-size:10px;font-weight:650;cursor:pointer}.template-categories button.selected{background:#17363b;color:#fff;border-color:#17363b}
        .template-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:11px}.template-card{text-align:left;border:1px solid #e8edef;border-radius:11px;background:#fff;padding:15px;cursor:pointer;min-width:0;transition:border-color .15s,box-shadow .15s}.template-card:hover{border-color:#9bbeb4}.template-card.active{border-color:#16866f;box-shadow:0 0 0 2px rgba(22,134,111,.1);background:#fbfefd}.template-card-top{display:flex;align-items:center;gap:8px}.template-number{font-size:9px;color:#a0aaae;font-weight:750}.template-category{font-size:9px;color:#718087;background:#f3f6f6;border-radius:20px;padding:4px 7px}.template-radio{margin-left:auto;width:17px;height:17px;border:1px solid #dbe3e5;border-radius:50%;display:grid;place-items:center;font-size:10px;color:#fff}.template-card.active .template-radio{background:#16866f;border-color:#16866f}
        .template-card h3{font-size:13px;margin:13px 0 6px;color:#1c3036}.template-card p{font-size:10px;line-height:1.55;color:#7c8a90;margin:0;min-height:48px}.template-outcomes{display:flex;flex-wrap:wrap;gap:5px;margin-top:13px}.template-outcomes span,.template-chips span{font-size:9px;color:#56716b;background:#eff6f3;border-radius:5px;padding:5px 7px}
        .template-setup{padding:22px;position:sticky;top:18px}.template-setup-label{font-size:9px;letter-spacing:1.4px;color:#849198;font-weight:800}.template-preview-icon{width:42px;height:42px;margin-top:18px;background:#eaf5f0;color:#16866f;border-radius:12px;display:grid;place-items:center;font-size:19px;font-weight:750}.template-setup h2{font-size:18px;letter-spacing:-.5px;margin:13px 0 6px}.template-preview-description{font-size:11px;line-height:1.65;color:#77868c;margin:0}.template-preview-section{border-top:1px solid #edf0f1;margin-top:18px;padding-top:15px}.template-preview-section>b{font-size:10px;color:#34474d}.template-chips{display:flex;flex-wrap:wrap;gap:6px;margin-top:10px}.template-preview-section ul{padding-left:17px;margin:9px 0 0;color:#738188;font-size:10px;line-height:1.9}
        .template-name-label{display:block;font-size:10px;font-weight:700;margin:20px 0 7px;color:#34474d}.template-setup input{width:100%;box-sizing:border-box;border:1px solid #dfe6e8;border-radius:8px;padding:11px 12px;font:inherit;font-size:12px;outline:none}.template-setup input:focus{border-color:#16866f;box-shadow:0 0 0 3px rgba(22,134,111,.1)}.template-note{font-size:9px;line-height:1.55;color:#8b989d;margin:11px 0 14px}.template-create{width:100%;border:0;border-radius:8px;background:#17363b;color:#fff;padding:13px 14px;font-size:11px;font-weight:700;cursor:pointer;display:flex;justify-content:space-between;align-items:center}.template-create:disabled{opacity:.5;cursor:not-allowed}.template-create span{font-size:16px}.template-empty,.template-loading{padding:35px 10px;text-align:center;color:#87949a;font-size:12px}.template-error{background:#fff2f0;color:#a43f35;border:1px solid #f0d5d1;border-radius:8px;padding:12px 14px;margin-bottom:18px;font-size:12px}
        @media(max-width:980px){.template-layout{grid-template-columns:minmax(0,1fr) 300px}.template-content{padding-left:20px;padding-right:20px}.template-library{padding:17px}}
        @media(max-width:760px){.template-topbar{padding:0 17px}.template-topbar>div{font-size:10px}.template-content{padding:24px 15px 45px}.template-intro{margin:25px 0}.template-layout{grid-template-columns:1fr}.template-setup{position:static;order:-1}.template-grid{grid-template-columns:1fr}.template-card p{min-height:0}.template-library-head>span{font-size:8px}}
      `}</style>
    </main>
  );
}
