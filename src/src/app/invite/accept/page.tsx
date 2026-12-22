"use client";

import { useEffect, useState } from "react";

type State = "checking" | "signed_out" | "verify_email" | "accepted" | "error";

export default function AcceptInvitationPage() {
  const [token, setToken] = useState("");
  const [state, setState] = useState<State>("checking");
  const [message, setMessage] = useState("Checking your invitation…");
  const [workspace, setWorkspace] = useState<{ name: string; slug: string } | null>(null);

  useEffect(() => {
    const value = new URLSearchParams(window.location.search).get("token") || "";
    setToken(value);
    if (!/^[a-f0-9]{64}$/i.test(value)) {
      setState("error");
      setMessage("This invitation link is invalid or incomplete.");
      return;
    }
    let active = true;
    void fetch("/api/workspace/invitations/accept", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token: value }),
    }).then(async (response) => {
      const data = await response.json();
      if (!active) return;
      if (response.status === 401) {
        setState("signed_out");
        setMessage("Sign in or create an account with the email address this invitation was sent to.");
      } else if (response.status === 403) {
        setState("verify_email");
        setMessage(data.error || "Verify your email address before accepting this invitation.");
      } else if (!response.ok) {
        setState("error");
        setMessage(data.error || "This invitation could not be accepted.");
      } else {
        setWorkspace(data.workspace);
        setState("accepted");
        setMessage("You have joined the workspace successfully.");
      }
    }).catch(() => {
      if (active) {
        setState("error");
        setMessage("We could not verify this invitation. Please try again.");
      }
    });
    return () => { active = false; };
  }, []);

  const next = "/invite/accept?token=" + encodeURIComponent(token);
  const signIn = "/auth/sign-in?next=" + encodeURIComponent(next);
  const signUp = "/auth/sign-up?next=" + encodeURIComponent(next);

  return <main className="auth-page">
    <a className="brand auth-brand" href="/"><span className="brand-mark">W</span><span>workforce<span className="brand-dot">.</span></span></a>
    <section className="auth-layout">
      <div className="auth-copy"><div className="eyebrow">WORKSPACE INVITATION</div><h1>Good work<br/>starts together.</h1><p>Join your team in AI Workforce. Your access is tied to the email address that received this invitation.</p></div>
      <section className="auth-form" aria-live="polite">
        <div className="eyebrow">TEAM ACCESS</div>
        <h2>{state === "accepted" ? "You're in" : state === "signed_out" ? "Sign in to continue" : state === "verify_email" ? "Verify your email" : "Accept invitation"}</h2>
        <p>{message}</p>
        {state === "checking" && <p className="loading-line">Checking…</p>}
        {state === "signed_out" && <div className="auth-switch"><a href={signIn}>Sign in</a> · <a href={signUp}>Create an account</a></div>}
        {state === "verify_email" && <p className="auth-legal">Use the same email address that received the invitation, and complete email verification before returning to this link.</p>}
        {state === "accepted" && workspace && <a className="primary-button auth-submit" href="/workforce">Open {workspace.name}</a>}
        {state === "error" && <a className="secondary-button" href="/">Return to AI Workforce</a>}
      </section>
    </section>
  </main>;
}
