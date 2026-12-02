"use client";

import WorkspaceIdentity from "@/components/workspace-identity";
import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";

type Agent = { id:string; name:string; status:string; agent_type:string };
type Config = {
  id:string; agent_id:string; public_key_prefix:string; allowed_origins:string[];
  display_name:string; welcome_message:string; accent_color:string;
  launcher_position:string; locale:string; is_enabled:boolean; agent_name?:string; agent_status?:string;
};

export default function LiveChatPage() {
  const [agents,setAgents]=useState<Agent[]>([]);
  const [config,setConfig]=useState<Config|null>(null);
  const [agentId,setAgentId]=useState("");
  const [displayName,setDisplayName]=useState("Support");
  const [welcome,setWelcome]=useState("Hi! How can we help?");
  const [domains,setDomains]=useState("");
  const [color,setColor]=useState("#315b4c");
  const [position,setPosition]=useState("right");
  const [locale,setLocale]=useState("auto");
  const [publicKey,setPublicKey]=useState("");
  const [loading,setLoading]=useState(true);
  const [saving,setSaving]=useState(false);
  const [error,setError]=useState("");
  const [notice,setNotice]=useState("");
  const [copied,setCopied]=useState(false);

  const activeAgents=useMemo(()=>agents.filter(a=>a.status!=="archived"),[agents]);
  const embedCode=publicKey && typeof window!=="undefined"
    ? '<script src="'+window.location.origin+'/webchat.js" data-key="'+publicKey+'" defer></script>'
    : "";
  const hostedUrl=publicKey && typeof window!=="undefined" ? window.location.origin+"/chat/"+publicKey : "";

  const refresh=useCallback(async()=>{
    const [agentRes,configRes]=await Promise.all([
      fetch("/api/agents",{cache:"no-store"}),
      fetch("/api/webchat/config",{cache:"no-store"}),
    ]);
    if(agentRes.status===401||configRes.status===401){window.location.href="/auth/sign-in";return;}
    const [agentData,configData]=await Promise.all([agentRes.json(),configRes.json()]);
    if(!agentRes.ok||!configRes.ok) throw new Error(agentData.error||configData.error||"Could not load Live Chat settings.");
    setAgents(agentData.agents||[]);
    if(configData.config){
      const c=configData.config as Config;
      setConfig(c);setAgentId(c.agent_id);setDisplayName(c.display_name);
      setWelcome(c.welcome_message);setDomains((c.allowed_origins||[]).filter((origin:string)=>origin!==window.location.origin).join(", "));
      setColor(c.accent_color);setPosition(c.launcher_position);setLocale(c.locale);
    }
  },[]);

  useEffect(()=>{void refresh().catch(e=>setError(e.message||"Could not load settings.")).finally(()=>setLoading(false));},[refresh]);

  async function save(event:FormEvent){
    event.preventDefault();setSaving(true);setError("");setNotice("");setCopied(false);
    const allowed_origins=domains.split(/[\n,]/).map(v=>v.trim()).filter(Boolean);
    try{
      const response=await fetch("/api/webchat/config",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({
        agent_id:agentId,display_name:displayName,welcome_message:welcome,
        allowed_origins,accent_color:color,launcher_position:position,locale
      })});
      const data=await response.json();
      if(!response.ok)throw new Error(data.error||"Could not save Live Chat.");
      setConfig(data.config);if(data.public_key)setPublicKey(data.public_key);
      setNotice(data.public_key?"Settings saved. Copy your installation code below; the key is shown only once.":"Settings saved. Existing embed key remains valid.");
    }catch(e){setError(e instanceof Error?e.message:"Could not save Live Chat.");}
    finally{setSaving(false);}
  }

  async function rotateKey(){
    if(!window.confirm("Regenerate the embed key? Existing website installations will stop working until you replace their key."))return;
    setSaving(true);setError("");setNotice("");
    try{
      const response=await fetch("/api/webchat/config/rotate",{method:"POST"});
      const data=await response.json();
      if(!response.ok)throw new Error(data.error||"Could not regenerate the key.");
      setPublicKey(data.public_key);setNotice("New embed key created. Replace the key on every installed website.");
    }catch(e){setError(e instanceof Error?e.message:"Could not regenerate the key.");}
    finally{setSaving(false);}
  }

  async function publish(next:boolean){
    setSaving(true);setError("");setNotice("");
    try{
      const response=await fetch("/api/webchat/config",{method:"PATCH",headers:{"Content-Type":"application/json"},body:JSON.stringify({is_enabled:next})});
      const data=await response.json();
      if(!response.ok)throw new Error(data.error||"Could not update publishing status.");
      setConfig(current=>current?{...current,...data.config}:current);
      setNotice(next?"Live Chat is now published.":"Live Chat has been paused.");
    }catch(e){setError(e instanceof Error?e.message:"Could not update publishing status.");}
    finally{setSaving(false);}
  }

  async function copyCode(){
    if(!embedCode)return;
    try{await navigator.clipboard.writeText(embedCode);setCopied(true);setNotice("Installation code copied.");}
    catch{setError("Clipboard access was blocked. Select and copy the code manually.");}
  }
  async function copyHostedUrl(){
    if(!hostedUrl)return;
    try{await navigator.clipboard.writeText(hostedUrl);setNotice("Hosted chat link copied.");}
    catch{setError("Clipboard access was blocked. Select and copy the link manually.");}
  }

  return (
    <main className="app-shell">
      <aside className="sidebar">
        <a className="brand" href="/workforce"><span className="brand-mark">W</span><span>workforce<span className="brand-dot">.</span></span></a>
        <WorkspaceIdentity/>
        <div className="nav-label">WORKSPACE</div>
        <nav className="side-nav">
          <a href="/workforce"><span>▦</span> Overview</a>
          <a href="/workforce/inbox"><span>▤</span> Inbox</a>
          <a href="/workforce/calendar"><span>▦</span> Calendar</a>
          <a href="/workforce/tasks"><span>☑</span> Tasks</a>
          <a href="/workforce/crm"><span>◫</span> CRM & records</a><a href="/workforce/inventory"><span>▣</span> Inventory</a>
          <a href="/workforce/automations"><span>⌘</span> Automations</a>
          <a href="/workforce/voice"><span>◖</span> Voice calls</a>
          <a href="/workforce/reports"><span>▥</span> Reports</a>
          <a href="/workforce/integrations"><span>◉</span> Integrations</a>
          <a className="active" href="/workforce/live-chat"><span>▣</span> Live Chat</a>
        </nav>
      </aside>
      <section className="main-panel">
        <header className="topbar"><div className="breadcrumb"><a href="/workforce">Workspace</a><span>/</span> Live Chat</div><div className="top-actions"><span className="live-status"><i/> Hosted website channel</span></div></header>
        <div className="page-content live-chat-setup">
          <div className="page-heading"><div><div className="eyebrow">CUSTOMER EXPERIENCE</div><h1>Live Chat</h1><p>Give visitors a direct line to your AI employee. One small code snippet installs the chat on your website.</p></div></div>
          {error&&<div className="notice compact" role="alert">{error}</div>}
          {notice&&<div className="notice compact" role="status">{notice}</div>}
          {loading?<p className="loading-line">Loading Live Chat…</p>:<>
            <div className="live-chat-intro">
              <div><span className="live-chat-icon">✳</span><div><strong>Hosted by AI Workforce</strong><p>No customer API keys, server setup or developer account required. Configure once, then copy the install code.</p></div></div>
              <span className={config?.is_enabled?"live-chat-state published":"live-chat-state"}>{config?.is_enabled?"Published":"Not published"}</span>
            </div>
            <form className="live-chat-card" onSubmit={save}>
              <div className="live-chat-card-head"><div><span className="eyebrow">01 · EMPLOYEE & EXPERIENCE</span><h2>Set up your chat assistant</h2><p>Choose which employee handles website conversations and how the chat appears.</p></div></div>
              <div className="live-chat-form-grid">
                <label className="wide">AI employee<select required value={agentId} onChange={e=>setAgentId(e.target.value)}><option value="">Choose an employee</option>{activeAgents.map(a=><option key={a.id} value={a.id}>{a.name} · {a.agent_type.replaceAll("_"," ")} · {a.status}</option>)}</select><small>You can configure this channel while an employee is still being prepared. Publishing becomes available after it passes readiness and is active.</small></label>
                <label>Chat name<input value={displayName} onChange={e=>setDisplayName(e.target.value)} maxLength={60} required/></label>
                <label>Language<select value={locale} onChange={e=>setLocale(e.target.value)}><option value="auto">Automatic</option><option value="en">English</option><option value="ar">Arabic</option><option value="fr">French</option></select></label>
                <label className="wide">Welcome message<textarea rows={2} value={welcome} onChange={e=>setWelcome(e.target.value)} maxLength={500} required/></label>
                <label>Brand color<input type="color" value={color} onChange={e=>setColor(e.target.value)}/></label>
                <label>Launcher position<select value={position} onChange={e=>setPosition(e.target.value)}><option value="right">Bottom right</option><option value="left">Bottom left</option></select></label>
                <label className="wide">Allowed website domains<textarea rows={2} value={domains} onChange={e=>setDomains(e.target.value)} placeholder={"https://yourcompany.com\nhttps://shop.yourcompany.com"}/><small>Enter website origins if you want to embed the widget. Leave blank if you only need the shareable hosted chat link. HTTPS is required for public sites.</small></label>
              </div>
              <div className="live-chat-actions"><button className="primary-button" disabled={saving||!activeAgents.length}>{saving?"Saving…":config?"Save changes":"Create Live Chat"}</button><span>Configuration is saved privately to your workspace.</span></div>
            </form>
            {config&&<div className="live-chat-card">
              <div className="live-chat-card-head"><div><span className="eyebrow">02 · INSTALLATION</span><h2>Put Live Chat on your website</h2><p>Copy this code and paste it just before the closing <code>&lt;/body&gt;</code> tag on your website.</p></div></div>
              {publicKey?<div className="live-chat-code"><code>{embedCode}</code><button className="secondary-button" onClick={copyCode}>{copied?"Copied":"Copy code"}</button></div>:<div className="live-chat-key-missing"><div><strong>Embed key is protected</strong><p>For security, the full key is shown only when created. If you no longer have your code, generate a new key and replace it on your website.</p></div><button className="secondary-button" disabled={saving} onClick={rotateKey}>Generate / rotate embed key</button></div>}
              {publicKey&&<div className="live-chat-share"><div><strong>Ready-to-share chat link</strong><p>Use this hosted page in your Instagram bio, email signature, ads or customer messages. No website installation is required.</p><code>{hostedUrl}</code></div><div className="live-chat-share-actions"><button className="secondary-button" onClick={copyHostedUrl}>Copy link</button><a className="secondary-button" href={hostedUrl} target="_blank" rel="noreferrer">Preview ↗</a></div></div>}
              <div className="live-chat-domain-summary"><span>Allowed domains</span><strong>{config.allowed_origins.filter((origin:string)=>origin!==window.location.origin).length?config.allowed_origins.filter((origin:string)=>origin!==window.location.origin).join(" · "):"Hosted page only"}</strong><span>Key fingerprint</span><code>{config.public_key_prefix}••••••••</code></div>
            </div>}
            {config&&<div className="live-chat-publish-card">
              <div><span className="eyebrow">03 · GO LIVE</span><h2>{config.is_enabled?"Your website chat is live":"Publish when you’re ready"}</h2><p>{config.is_enabled?"Visitors on your approved domains can now start conversations. All chats appear in the shared Inbox.":"Save your settings and install the code first. You can publish or pause the widget at any time."}</p></div>
              <button className={config.is_enabled?"secondary-button":"primary-button"} disabled={saving||!publicKey&&!config.is_enabled} onClick={()=>void publish(!config.is_enabled)}>{config.is_enabled?"Pause Live Chat":"Publish Live Chat"}</button>
            </div>}
            <div className="live-chat-help"><strong>What happens after installation?</strong><div><span>01</span><p>A visitor opens the chat and sends a message.</p><span>02</span><p>Your selected AI employee receives the message with its workspace context.</p><span>03</span><p>The reply appears in the visitor chat and the shared Inbox. If the conversation needs a person, your team can take over.</p></div><small>Human takeover is currently managed from the Inbox; full visitor-side handoff status and live push updates are still being completed.</small></div>
          </>}
        </div>
      </section>
    </main>
  );
}
