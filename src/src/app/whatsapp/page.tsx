"use client";

import { useCallback, useEffect, useRef, useState } from "react";

declare global {
  interface Window {
    FB?: {
      init: (options: Record<string, unknown>) => void;
      login: (callback: (response: any) => void, options: Record<string, unknown>) => void;
    };
    fbAsyncInit?: () => void;
  }
}

async function readJsonResponse(response: Response): Promise<Record<string, any>> {
  const raw = await response.text();
  if (!raw.trim()) throw new Error("The server returned an empty response (HTTP " + response.status + "). Please retry or contact the platform administrator.");
  try {
    const value: unknown = JSON.parse(raw);
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Invalid response");
    return value as Record<string, any>;
  } catch {
    throw new Error("The server returned an unreadable response (HTTP " + response.status + "). Please retry.");
  }
}

type Agent = { id: string; name: string; status: string };
type SignupSession = { phone_number_id: string; waba_id: string; business_id: string };

export default function WhatsAppPage() {
  const [agents, setAgents] = useState<Agent[]>([]);
  const [agentId, setAgentId] = useState("");
  const [pin, setPin] = useState("");
  const [config, setConfig] = useState<{ configured: boolean; app_id: string | null; config_id: string | null; graph_api_version: string } | null>(null);
  const [sdkReady, setSdkReady] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [channels, setChannels] = useState<any[]>([]);
  const pending = useRef<{ code?: string; session?: SignupSession }>({});
  const submitting = useRef(false);

  const refresh = useCallback(async () => {
    const [agentResponse, configResponse, integrationsResponse] = await Promise.all([
      fetch("/api/agents", { cache: "no-store" }),
      fetch("/api/integrations/whatsapp/config", { cache: "no-store" }),
      fetch("/api/integrations", { cache: "no-store" }),
    ]);
    if (agentResponse.status === 401 || configResponse.status === 401) {
      window.location.href = "/auth/sign-in";
      return;
    }
    const [agentData, configData, integrationData] = await Promise.all([
      readJsonResponse(agentResponse), readJsonResponse(configResponse), readJsonResponse(integrationsResponse),
    ]);
    if (!agentResponse.ok || !configResponse.ok || !integrationsResponse.ok) {
      throw new Error(agentData.error || configData.error || integrationData.error || "Could not load channel settings.");
    }
    setAgents(agentData.agents || []);
    if (
      typeof configData.configured !== "boolean" ||
      !(configData.app_id === null || typeof configData.app_id === "string") ||
      !(configData.config_id === null || typeof configData.config_id === "string") ||
      typeof configData.graph_api_version !== "string"
    ) {
      throw new Error("WhatsApp setup returned an invalid configuration response.");
    }
    setConfig({
      configured: configData.configured,
      app_id: configData.app_id,
      config_id: configData.config_id,
      graph_api_version: configData.graph_api_version,
    });
    setChannels((integrationData.channels || []).filter((channel: any) => channel.channel === "whatsapp"));
    setAgentId((current) => current || agentData.agents?.[0]?.id || "");
  }, []);

  useEffect(() => {
    let active = true;
    void refresh().catch((cause) => {
      if (active) setError(cause instanceof Error ? cause.message : "Could not load channel settings.");
    }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [refresh]);

  const completeSignup = useCallback(async () => {
    const current = pending.current;
    if (!current.code || !current.session || submitting.current) return;
    if (!agentId || !/^\d{6}$/.test(pin)) {
      setError("Choose an AI employee and enter the six-digit WhatsApp security PIN before connecting.");
      return;
    }
    submitting.current = true;
    setBusy(true);
    setError("");
    setNotice("Securing the Meta connection and registering your business number…");
    const code = current.code;
    const session = current.session;
    pending.current = {};
    try {
      const response = await fetch("/api/integrations/whatsapp/connect", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          code,
          phone_number_id: session.phone_number_id,
          waba_id: session.waba_id,
          business_id: session.business_id,
          agent_id: agentId,
          pin,
        }),
      });
      const data = await readJsonResponse(response);
      if (!response.ok) throw new Error(data.error || "WhatsApp could not be connected.");
      setNotice("WhatsApp Business is connected. Your AI employee is linked to this number.");
      setPin("");
      await refresh();
    } catch (cause) {
      setNotice("");
      setError(cause instanceof Error ? cause.message : "WhatsApp could not be connected.");
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }, [agentId, pin, refresh]);

  useEffect(() => {
    if (!config?.configured || !config.app_id) return;
    let script = document.querySelector<HTMLScriptElement>('script[data-meta-sdk="true"]');
    window.fbAsyncInit = () => {
      window.FB?.init({
        appId: config.app_id,
        autoLogAppEvents: true,
        xfbml: true,
        version: config.graph_api_version,
      });
      setSdkReady(true);
    };
    if (window.FB) {
      window.fbAsyncInit();
    } else if (!script) {
      script = document.createElement("script");
      script.async = true;
      script.defer = true;
      script.crossOrigin = "anonymous";
      script.src = "https://connect.facebook.net/en_US/sdk.js";
      script.dataset.metaSdk = "true";
      script.onerror = () => setError("Meta Login could not load. Check browser privacy settings and try again.");
      document.head.appendChild(script);
    }

    const onMessage = (event: MessageEvent) => {
      let host = "";
      try { host = new URL(event.origin).hostname; } catch { return; }
      if (host !== "facebook.com" && !host.endsWith(".facebook.com")) return;
      let data: any;
      try { data = typeof event.data === "string" ? JSON.parse(event.data) : event.data; }
      catch { return; }
      if (data?.type !== "WA_EMBEDDED_SIGNUP") return;
      if (data.event === "CANCEL") {
        setNotice("");
        setError("WhatsApp setup was cancelled. You can start again whenever you're ready.");
        pending.current = {};
        return;
      }
      if (data.event === "ERROR") {
        setNotice("");
        setError("Meta reported an issue during WhatsApp setup. Please review the details in the Meta signup window and retry.");
        pending.current = {};
        return;
      }
      if (data.event === "FINISH" && data.data?.phone_number_id && data.data?.waba_id && data.data?.business_id) {
        pending.current.session = {
          phone_number_id: String(data.data.phone_number_id),
          waba_id: String(data.data.waba_id),
          business_id: String(data.data.business_id),
        };
        void completeSignup();
      }
    };
    window.addEventListener("message", onMessage);
    return () => {
      window.removeEventListener("message", onMessage);
      if (window.fbAsyncInit) delete window.fbAsyncInit;
    };
  }, [config, completeSignup]);

  function launchSignup() {
    setError("");
    setNotice("");
    if (!window.FB || !config?.config_id || !agentId || !/^\d{6}$/.test(pin)) return;
    pending.current = {};
    window.FB.login((response) => {
      const code = response?.authResponse?.code;
      if (typeof code === "string" && code.length > 0) {
        pending.current.code = code;
        void completeSignup();
      } else {
        setNotice("");
        setError("Meta did not return a signup code. Please try connecting again.");
      }
    }, {
      config_id: config.config_id,
      response_type: "code",
      override_default_response_type: true,
      extras: { setup: {} },
    });
  }

  return (
    <main className="wa-connect-page">
      <header className="wa-connect-topbar">
        <a href="/workforce" className="wa-back-link">← Workspace</a>
        <span className="wa-topbar-label">CHANNEL CONNECTION</span>
      </header>
      <div className="wa-connect-content">
        <div className="wa-connect-heading">
          <div className="wa-heading-icon">◉</div>
          <div>
            <div className="wa-eyebrow">MESSAGING CHANNELS</div>
            <h1>Connect WhatsApp Business</h1>
            <p>Let your AI employees handle customer conversations on your business number.</p>
          </div>
        </div>

        {error && <div className="wa-alert wa-alert-error" role="alert">{error}</div>}
        {notice && <div className="wa-alert wa-alert-success" role="status">{notice}</div>}

        <section className="wa-connect-card">
          <div className="wa-card-title">
            <div>
              <span className="wa-section-kicker">SECURE CONNECTION</span>
              <h2>Connect your business number</h2>
              <p>Sign in with Meta. Your access token is exchanged and encrypted securely on our servers.</p>
            </div>
            <span className="wa-meta-mark">Meta</span>
          </div>

          {loading ? <div className="wa-loading">Preparing your connection…</div> : !config?.configured ? (
            <div className="wa-setup-needed">
              <strong>Platform setup is still in progress</strong>
              <p>Action required from the AI Workforce platform owner: complete the Meta app setup and add the WhatsApp Embedded Signup configuration. Customers will not need API keys or technical credentials.</p>
            </div>
          ) : (
            <>
              <label className="wa-field">
                <span>AI employee</span>
                <select value={agentId} onChange={(event) => setAgentId(event.target.value)} disabled={busy}>
                  <option value="">Choose which employee handles this number</option>
                  {agents.map((agent) => <option value={agent.id} key={agent.id}>{agent.name}</option>)}
                </select>
              </label>

              <label className="wa-field">
                <span>WhatsApp two-step verification PIN</span>
                <input
                  type="password"
                  value={pin}
                  onChange={(event) => setPin(event.target.value.replace(/\D/g, "").slice(0, 6))}
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  maxLength={6}
                  placeholder="6-digit PIN"
                  disabled={busy}
                />
                <small>Choose or enter the six-digit PIN that will protect this WhatsApp Business number. Keep it somewhere safe.</small>
              </label>

              <button className="wa-meta-button" type="button" onClick={launchSignup} disabled={!sdkReady || busy || !agentId || pin.length !== 6}>
                {busy ? "Connecting…" : sdkReady ? "Continue with Facebook" : "Loading secure Meta login…"}
                <span>↗</span>
              </button>
              <div className="wa-security-note"><span>✓</span> Meta-hosted signup · Encrypted credentials · No access token is exposed to your browser</div>
            </>
          )}
        </section>

        <section className="wa-connected-section">
          <div className="wa-connected-heading">
            <div><span className="wa-section-kicker">YOUR CHANNELS</span><h2>Connected numbers</h2></div>
            <span className="wa-count">{channels.length}</span>
          </div>
          {channels.length === 0 ? (
            <p className="wa-empty">No WhatsApp numbers connected yet.</p>
          ) : channels.map((channel) => (
            <div className="wa-channel-row" key={channel.id}>
              <span className="wa-channel-icon">◉</span>
              <div><strong>{channel.display_name || "WhatsApp Business"}</strong><small>{channel.phone_number || channel.external_account_id}</small></div>
              <span className="wa-connected-pill">{channel.status}</span>
            </div>
          ))}
        </section>
      </div>
    </main>
  );
}
