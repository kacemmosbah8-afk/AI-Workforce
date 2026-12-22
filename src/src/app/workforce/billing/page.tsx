"use client";

import WorkspaceIdentity from "@/components/workspace-identity";

import { useCallback, useEffect, useState } from "react";

declare global {
  interface Window {
    Paddle?: {
      Initialize: (options: Record<string, unknown>) => void;
      Environment: { set: (environment: "sandbox" | "production") => void };
      Checkout: { open: (options: Record<string, unknown>) => void };
    };
  }
}

const usageLabels: Record<string, { label: string; limitKey: string; unit: string }> = {
  ai_requests: { label: "AI requests", limitKey: "ai_requests_per_month", unit: "requests" },
  ai_tokens: { label: "AI tokens", limitKey: "ai_tokens_per_month", unit: "tokens" },
  outbound_messages: { label: "Outbound messages (all channels)", limitKey: "outbound_messages_per_month", unit: "messages" },
  workflow_runs: { label: "Workflow runs", limitKey: "workflow_runs_per_month", unit: "runs" },
  voice_minutes: { label: "Voice minutes", limitKey: "voice_minutes_per_month", unit: "minutes" },
};

export default function BillingPage() {
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [paddleReady, setPaddleReady] = useState(false);
  const [billingInterval, setBillingInterval] = useState<"month" | "year">("month");

  const refresh = useCallback(async () => {
    const response = await fetch("/api/billing", { cache: "no-store" });
    if (response.status === 401) { window.location.href = "/auth/sign-in"; return; }
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || "Could not load billing.");
    setData(result);
  }, []);

  useEffect(() => {
    void refresh().catch((cause) => setError(cause.message || "Could not load billing."))
      .finally(() => setLoading(false));
  }, [refresh]);

  useEffect(() => {
    if (!data?.paddle_client_token) return;
    const initialize = () => {
      if (!window.Paddle) return false;
      if (data.payment_environment === "sandbox") window.Paddle.Environment.set("sandbox");
      window.Paddle.Initialize({
        token: data.paddle_client_token,
        eventCallback: (event: any) => {
          if (event?.name === "checkout.completed") {
            setNotice("Payment completed. Your subscription is being synchronized securely.");
            window.setTimeout(() => { void refresh(); }, 2500);
          }
          if (event?.name === "checkout.closed") setNotice("Checkout closed. You can continue whenever you're ready.");
        },
      });
      setPaddleReady(true);
      return true;
    };
    if (initialize()) return;
    let script = document.querySelector<HTMLScriptElement>('script[data-paddle-sdk="true"]');
    if (!script) {
      script = document.createElement("script");
      script.src = "https://cdn.paddle.com/paddle/v2/paddle.js";
      script.async = true;
      script.dataset.paddleSdk = "true";
      script.onload = () => { initialize(); };
      script.onerror = () => setError("Paddle Checkout could not load.");
      document.head.appendChild(script);
    } else {
      script.addEventListener("load", initialize, { once: true });
    }
  }, [data?.paddle_client_token, data?.payment_environment, refresh]);

  async function checkout(planKey: string, interval: "month" | "year") {
    const busyKey = planKey + ":" + interval;
    setBusy(busyKey); setError(""); setNotice("");
    try {
      const response = await fetch("/api/billing/checkout", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ plan_key: planKey, billing_interval: interval }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Could not start checkout.");
      if (!window.Paddle || !paddleReady) throw new Error("Secure checkout is still loading. Please try again.");
      window.Paddle.Checkout.open({ transactionId: result.transaction_id });
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Could not start checkout."); }
    finally { setBusy(null); }
  }

  async function manageBilling() {
    setBusy("portal"); setError(""); setNotice("");
    try {
      const response = await fetch("/api/billing/portal", { method: "POST" });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Could not open billing portal.");
      window.location.href = result.url;
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Could not open billing portal."); }
    finally { setBusy(null); }
  }

  const currentPlan = data?.current_plan?.plan_key || "free";
  const currentSubscription = data?.subscription;
  const limits = currentSubscription?.limits || data?.current_plan?.limits || {};
  const usage = data?.usage || {};
  const hasPaidSubscription = currentSubscription && ["active", "trialing", "past_due", "paused"].includes(currentSubscription.status);
  const currentBillingInterval = currentSubscription?.billing_interval === "year" ? "year" : "month";
  const currentPlanDetails = (data?.plans || []).find((plan: any) => plan.plan_key === currentPlan);
  const currentPrice = currentPlanDetails?.prices?.[currentBillingInterval] || null;
  const trialEnd = currentSubscription?.trial_ends_at ? new Date(currentSubscription.trial_ends_at) : null;
  const trialDaysRemaining = trialEnd && Number.isFinite(trialEnd.getTime())
    ? Math.ceil((trialEnd.getTime() - Date.now()) / 86400000)
    : null;

  function money(price: any) {
    if (!price) return "Price not configured";
    const amount = Number(price.amount);
    if (!Number.isFinite(amount)) return "Price available at checkout";
    try {
      return new Intl.NumberFormat(undefined, { style: "currency", currency: price.currency_code }).format(amount);
    } catch { return amount + " " + price.currency_code; }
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
          <a href="/workforce/tasks"><span>☑</span> Tasks</a>
          <a href="/workforce/crm"><span>◫</span> CRM & records</a><a href="/workforce/inventory"><span>▣</span> Inventory</a>
          <a href="/workforce/automations"><span>⌘</span> Automations</a>
          <a href="/workforce/reports"><span>▥</span> Reports</a>
          <a href="/workforce/integrations"><span>◉</span> Integrations</a>
        </nav>
        <div className="sidebar-bottom"><div className="nav-label">SETTINGS</div><a className="side-link active" href="/workforce/billing">◇ Plan & billing</a><a className="side-link" href="/workforce/settings">⚙ Workspace settings</a></div>
      </aside>
      <section className="main-panel">
        <header className="topbar"><div className="breadcrumb"><a href="/workforce">Workspace</a> <span>/</span> Plan & billing</div><div className="top-actions"><span className="live-status"><i/> Subscription management</span></div></header>
        <div className="page-content">
          <div className="page-heading"><div><div className="eyebrow">SUBSCRIPTION & USAGE</div><h1>Plan & billing</h1><p>Choose the capacity your AI workforce needs and keep track of usage.</p></div></div>
          {error && <div className="notice compact" role="alert">{error}</div>}
          {notice && <div className="notice compact" role="status">{notice}</div>}
          {loading ? <p className="loading-line">Loading plans and usage…</p> : <>
            <section className="billing-current-card">
              <div><span className="eyebrow">CURRENT WORKSPACE PLAN</span><h2>{data?.current_plan?.plan_name || "Free"}</h2><p>{currentSubscription ? [
                  "Subscription status: " + currentSubscription.status,
                  currentSubscription.trial_ends_at && currentSubscription.status === "trialing"
                    ? "Trial ends " + new Date(currentSubscription.trial_ends_at).toLocaleDateString()
                    : null,
                  currentSubscription.cancel_at_period_end
                    ? "Cancellation scheduled for " + (currentSubscription.current_period_end ? new Date(currentSubscription.current_period_end).toLocaleDateString() : "the end of the current billing period")
                    : currentSubscription.next_billed_at
                      ? "Next billing date " + new Date(currentSubscription.next_billed_at).toLocaleDateString()
                      : null,
                ].filter(Boolean).join(" · ") : "No paid subscription is active for this workspace."}</p></div>
              <div className="billing-current-actions">{currentSubscription?.provider === "paddle" && <button className="secondary-button" onClick={manageBilling} disabled={busy === "portal"}>{busy === "portal" ? "Opening…" : "Manage subscription ↗"}</button>}<span className={"billing-status " + (currentSubscription?.status === "active" ? "active" : "")}>{currentSubscription?.status || "Free plan"}</span></div>
            </section>

            {data?.notifications?.length > 0 && <section className="billing-history-card" aria-label="Billing notices">
              <div className="billing-section-heading"><div><h2>Account notices</h2><p>Important trial and payment updates for this workspace.</p></div></div>
              <div className="billing-notice-list">
                {data.notifications.map((notice: any) => <article className={notice.notice_type === "payment_past_due" ? "billing-setup-note" : "billing-trial-disclosure"} key={notice.id}>
                  <b>{notice.title}</b>
                  <p>{notice.body}</p>
                  <small>{new Date(notice.created_at).toLocaleString()}</small>
                </article>)}
              </div>
            </section>}

            {currentSubscription?.status === "past_due" && <section className="billing-setup-note" role="alert"><b>Payment needs attention.</b><p>Paddle has reported an overdue payment for this subscription. Update your payment method in the billing portal to avoid an interruption to your AI workforce.</p><button className="secondary-button" onClick={manageBilling} disabled={busy === "portal"}>{busy === "portal" ? "Opening…" : "Update payment method ↗"}</button></section>}
            {currentSubscription?.status === "trialing" && trialEnd && <section className="billing-trial-disclosure" role="status"><b>{trialDaysRemaining !== null && trialDaysRemaining <= 1 ? "Your free trial ends soon" : "Your free trial is active"}</b><p>{trialDaysRemaining !== null && trialDaysRemaining < 0 ? "The recorded trial end date has passed. Subscription status is being confirmed by the billing provider." : "Your trial ends " + trialEnd.toLocaleString() + "."}{currentPrice ? " The configured renewal price is " + money(currentPrice) + " per " + currentBillingInterval + " after the trial." : ""} You can manage or cancel your subscription through the billing portal.</p>{currentSubscription.provider === "paddle" && <button className="secondary-button" onClick={manageBilling} disabled={busy === "portal"}>Manage trial ↗</button>}</section>}
            {currentSubscription?.cancel_at_period_end && <section className="billing-trial-disclosure" role="status"><b>Cancellation is scheduled</b><p>Your paid access is expected to continue until {currentSubscription.current_period_end ? new Date(currentSubscription.current_period_end).toLocaleString() : "the end of the current billing period"}. The billing provider remains the source of truth for the final cancellation date.</p>{currentSubscription.provider === "paddle" && <button className="secondary-button" onClick={manageBilling} disabled={busy === "portal"}>Review cancellation ↗</button>}</section>}
            {currentSubscription?.status === "paused" && <section className="billing-setup-note" role="status"><b>This subscription is paused.</b><p>Paid features may be unavailable while the provider reports this status. Review your subscription in the billing portal.</p>{currentSubscription.provider === "paddle" && <button className="secondary-button" onClick={manageBilling} disabled={busy === "portal"}>Review subscription ↗</button>}</section>}

            <div className="billing-section-heading"><div><h2>Choose your plan</h2><p>Every paid plan starts with a seven-day free trial and requires a payment method at signup.</p></div><span className="billing-provider-label">SECURE CHECKOUT BY PADDLE</span></div>
            <div className="billing-interval-switch" role="group" aria-label="Billing interval">
              <button type="button" className={billingInterval === "month" ? "selected" : ""} aria-pressed={billingInterval === "month"} onClick={() => setBillingInterval("month")}>Monthly</button>
              <button type="button" className={billingInterval === "year" ? "selected" : ""} aria-pressed={billingInterval === "year"} onClick={() => setBillingInterval("year")}>Annual</button>
            </div>
            <div className="billing-plan-grid">
              {(data?.plans || []).map((plan: any) => {
                const isCurrent = currentPlan === plan.plan_key;
                const free = plan.plan_key === "free";
                const selectedPrice = plan.prices?.[billingInterval] || null;
                const canCheckout = Boolean(selectedPrice?.checkout_ready) && !hasPaidSubscription;
                const busyKey = plan.plan_key + ":" + billingInterval;
                const monthlyAmount = Number(plan.prices?.month?.amount);
                const annualAmount = Number(plan.prices?.year?.amount);
                const savesTwoMonths = Number.isFinite(monthlyAmount) && Number.isFinite(annualAmount) &&
                  monthlyAmount > 0 && Math.abs(annualAmount - monthlyAmount * 10) < 0.02;
                return <article key={plan.id} className={"billing-plan-card " + (plan.plan_key === "pro" ? "featured" : "")}>
                  <div className="billing-plan-top"><div><span className="eyebrow">{plan.plan_key.toUpperCase()}</span><h3>{plan.name}</h3></div>{isCurrent && <span className="billing-current-label">CURRENT</span>}</div>
                  <div className="billing-price">{free ? "Free" : money(selectedPrice)}<small>{free ? " forever" : billingInterval === "year" ? " / year" : " / month"}</small></div>
                  {!free && billingInterval === "year" && savesTwoMonths && <p className="billing-interval-note">Equivalent to 10 monthly payments — two months free</p>}
                  <p className="billing-plan-description">{plan.description}</p>
                  {!free && selectedPrice?.trial_ready && <div className="billing-trial-disclosure"><b>7-day free trial · card required</b><p>No charge today. After the trial, your subscription renews at {money(selectedPrice)} per {billingInterval === "year" ? "year" : "month"} unless you cancel before the trial ends.</p></div>}
                  {!free && selectedPrice && !selectedPrice.trial_ready && <div className="billing-trial-disclosure warning"><b>Trial setup incomplete</b><p>This price is not configured for the required seven-day card-required free trial. Checkout is disabled.</p></div>}
                  <ul>{Object.entries(plan.features || {}).filter(([, enabled]) => enabled === true).map(([feature]) => <li key={feature}><span>✓</span>{feature.replace(/_/g," ")}</li>)}</ul>
                  {free ? <button className="billing-plan-button muted" disabled>{isCurrent ? "Current plan" : "Included"}</button> :
                    <button className="billing-plan-button" disabled={!canCheckout || isCurrent || busy !== null} onClick={() => void checkout(plan.plan_key, billingInterval)}>
                      {busy === busyKey ? "Preparing checkout…" : hasPaidSubscription ? "Manage current subscription" : isCurrent ? "Current plan" : canCheckout ? "Start 7-day trial" : "Awaiting platform setup"}
                    </button>}
                </article>;
              })}
            </div>

            <section className="billing-usage-card">
              <div className="billing-section-heading"><div><h2>Monthly usage</h2><p>Usage resets at the start of each calendar month. WhatsApp: {Number(usage.whatsapp_messages || 0).toLocaleString()} · Instagram: {Number(usage.instagram_messages || 0).toLocaleString()} · Email: {Number(usage.email_messages || 0).toLocaleString()}</p></div></div>
              <div className="billing-usage-grid">
                {Object.entries(usageLabels).map(([metric, item]) => {
                  const used = Number(usage[metric] || 0);
                  const limit = Number(limits[item.limitKey] || 0);
                  const percent = limit > 0 ? Math.min(100, used / limit * 100) : 0;
                  return <div className="billing-usage-item" key={metric}><div><b>{item.label}</b><span>{used.toLocaleString()} / {limit.toLocaleString()} {item.unit}</span></div><div className="billing-usage-track"><i style={{ width: percent + "%" }}/></div></div>;
                })}
                <div className="billing-usage-item"><div><b>Knowledge storage</b><span>{(Number(usage.knowledge_storage_bytes || 0)/1048576).toFixed(1)} / {(Number(limits.knowledge_storage_bytes || 0)/1048576).toFixed(0)} MB</span></div><div className="billing-usage-track"><i style={{ width: Math.min(100,Number(usage.knowledge_storage_bytes || 0)/Math.max(1,Number(limits.knowledge_storage_bytes || 1))*100) + "%" }}/></div></div>
                {[
                  ["AI employees","active_agents","active_agents"],
                  ["Workflows","workflows","max_workflows"],
                  ["Team members","team_members","team_members"],
                  ["Connected channels","channels","channels"],
                ].map(([label,usedKey,limitKey]) => {
                  const used=Number(usage[usedKey]||0),limit=Number(limits[limitKey]||0);
                  return <div className="billing-usage-item" key={usedKey}><div><b>{label}</b><span>{used.toLocaleString()} / {limit.toLocaleString()}</span></div><div className="billing-usage-track"><i style={{width:(limit>0?Math.min(100,used/limit*100):0)+"%"}}/></div></div>;
                })}
              </div>
            </section>
            <section className="billing-history-card">
              <div className="billing-section-heading"><div><h2>Payment history</h2><p>Recent subscription charges and billing events.</p></div></div>
              {!data?.transactions?.length ? <div className="muted-empty"><span>▤</span><p>Your invoices and payment records will appear here after the first successful checkout.</p></div> :
                <div className="table-scroll"><table><thead><tr><th>TRANSACTION</th><th>DATE</th><th>AMOUNT</th><th>STATUS</th><th>INVOICE</th></tr></thead><tbody>{data.transactions.map((item: any) => <tr key={item.provider_transaction_id}><td><b>{item.provider_transaction_id.slice(0,14)}…</b></td><td>{new Date(item.completed_at || item.created_at).toLocaleDateString()}</td><td>{item.currency_code || ""} {item.total_amount ?? "—"}</td><td>{item.status}</td><td>{item.invoice_url ? <a href={item.invoice_url} target="_blank" rel="noreferrer">View invoice ↗</a> : "—"}</td></tr>)}</tbody></table></div>}
            </section>
            {data?.adjustments?.length > 0 && <section className="billing-history-card">
              <div className="billing-section-heading"><div><h2>Refunds & payment adjustments</h2><p>Refund approvals, credits and disputes reported by Paddle.</p></div></div>
              <div className="table-scroll"><table><thead><tr><th>ADJUSTMENT</th><th>RELATED TRANSACTION</th><th>TYPE</th><th>STATUS</th><th>AMOUNT</th></tr></thead><tbody>
                {data.adjustments.map((item: any) => <tr key={item.provider_adjustment_id}>
                  <td><b>{item.provider_adjustment_id.slice(0,14)}…</b></td>
                  <td>{item.provider_transaction_id.slice(0,14)}…</td>
                  <td>{item.action.replace(/_/g," ")}</td>
                  <td>{item.status.replace(/_/g," ")}</td>
                  <td>{item.currency_code || ""} {item.total_amount ?? "—"}</td>
                </tr>)}
              </tbody></table></div>
            </section>}
            {!data?.payment_provider_ready && <div className="billing-setup-note"><b>Paid checkout is not active yet.</b><p>The platform owner must configure Paddle API credentials, the signed webhook destination and paid-plan price IDs. Workspace customers do not need to enter payment API keys.</p></div>}
          </>}
        </div>
      </section>
    </main>
  );
}
