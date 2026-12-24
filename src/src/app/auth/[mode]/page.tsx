"use client";

import { use, useState } from "react";
import { authClient } from "@/lib/auth/client";

export default function AuthPage({ params }: { params: Promise<{ mode: string }> }) {
  const { mode } = use(params);
  const signup = mode === "sign-up";
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [otp, setOtp] = useState("");
  const [verificationPending, setVerificationPending] = useState(false);
  const [verificationEmail, setVerificationEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  function safeNextPath() {
    const requested = new URLSearchParams(window.location.search).get("next") || "/workforce";
    return requested.startsWith("/") && !requested.startsWith("//") ? requested : "/workforce";
  }

  function continueAfterAuth() {
    window.location.assign(safeNextPath());
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const result = signup
        ? await authClient.signUp.email({ name, email, password })
        : await authClient.signIn.email({ email, password });
      if (result.error) {
        const code = String(result.error.code || "").toUpperCase();
        if (!signup && (code.includes("EMAIL_NOT_VERIFIED") || /email.*(not verified|verify)/i.test(result.error.message || ""))) {
          setVerificationEmail(email);
          setVerificationPending(true);
          setNotice("Verify your email with the code sent to your inbox, then continue.");
          return;
        }
        throw new Error(result.error.message || "Authentication failed.");
      }
      if (signup) {
        setVerificationEmail(email);
        setVerificationPending(true);
        setNotice("We sent a verification code to your email. Enter it below to activate your account.");
        return;
      }
      continueAfterAuth();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not authenticate. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  async function resendCode() {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const response = await fetch("/api/auth/email-otp/send-verification-otp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: verificationEmail, type: "email-verification" }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.message || data.error || "Could not send a new verification code.");
      setNotice("A new verification code has been sent.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not send a new verification code.");
    } finally {
      setBusy(false);
    }
  }

  async function verifyEmail(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const response = await fetch("/api/auth/email-otp/verify-email", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: verificationEmail, otp: otp.trim() }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.message || data.error || "The verification code is invalid or expired.");
      const signedIn = await authClient.signIn.email({ email: verificationEmail, password });
      if (signedIn.error) {
        setNotice("Email verified. Sign in with your password to continue.");
        setVerificationPending(false);
        return;
      }
      continueAfterAuth();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not verify your email.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="auth-page">
      <a className="brand auth-brand" href="/"><span className="brand-mark">W</span><span>workforce<span className="brand-dot">.</span></span></a>
      <section className="auth-layout">
        <div className="auth-copy">
          <div className="auth-kicker"><span className="auth-kicker-dot"/> AI WORKFORCE PLATFORM</div>
          <h1>One workspace.<br/>A smarter team.</h1>
          <p>Coordinate AI employees, customer conversations and business operations in one connected workspace.</p>
          <div className="auth-system" aria-label="Platform overview">
            <div className="auth-system-head"><span>WORKSPACE SYSTEM</span><span className="auth-system-live"><i/> Connected</span></div>
            <div className="auth-system-row"><span className="auth-system-icon"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6"><rect x="4" y="5" width="16" height="14" rx="3"/><path d="M8 10h8M8 14h5"/></svg></span><span><b>AI employees</b><small>Roles & responsibilities</small></span><span className="auth-system-arrow">↗</span></div>
            <div className="auth-system-row"><span className="auth-system-icon"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6"><path d="M4 5h16v12H9l-5 4z"/><path d="M8 10h8"/></svg></span><span><b>Conversations</b><small>Connected channels</small></span><span className="auth-system-arrow">↗</span></div>
            <div className="auth-system-row"><span className="auth-system-icon"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6"><rect x="4" y="4" width="16" height="16" rx="3"/><path d="m8 12 3 3 5-6"/></svg></span><span><b>Operations</b><small>Tasks & follow-ups</small></span><span className="auth-system-arrow">↗</span></div>
          </div>
          <div className="auth-proof"><span className="auth-proof-line"/> Human oversight, built in.</div>
        </div>
        <section className="auth-form">
          <div className="eyebrow">{verificationPending ? "EMAIL VERIFICATION" : signup ? "GET STARTED" : "WELCOME BACK"}</div>
          <h2>{verificationPending ? "Check your inbox" : signup ? "Create your workspace" : "Sign in to Workforce"}</h2>
          <p>{verificationPending ? "Enter the six-digit code sent to " + verificationEmail + "." : signup ? "Start building your AI team in minutes." : "Continue where your team left off."}</p>
          {error && <div className="form-error" role="alert">{error}</div>}
          {notice && <div className="form-success" role="status">{notice}</div>}
          {verificationPending ? (
            <form onSubmit={verifyEmail}>
              <label>Email verification code<input inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} required value={otp} onChange={(event) => setOtp(event.target.value.replace(/\D/g, "").slice(0, 6))} placeholder="6-digit code"/></label>
              <button className="primary-button auth-submit" disabled={busy || otp.length !== 6}>{busy ? "Verifying…" : "Verify email"}</button>
              <button className="secondary-button" type="button" disabled={busy} onClick={() => void resendCode()}>Resend code</button>
              <div className="auth-switch"><a href={"/auth/sign-in?next=" + encodeURIComponent(safeNextPath())}>Back to sign in</a></div>
            </form>
          ) : (
            <form onSubmit={submit}>
              {signup && <label>Full name<input value={name} onChange={(event) => setName(event.target.value)} required autoComplete="name" placeholder="Your name"/></label>}
              <label>Work email<input type="email" value={email} onChange={(event) => setEmail(event.target.value)} required autoComplete="email" placeholder="you@company.com"/></label>
              <label>Password<input type="password" value={password} onChange={(event) => setPassword(event.target.value)} required minLength={8} autoComplete={signup ? "new-password" : "current-password"} placeholder="At least 8 characters"/></label>
              <button className="primary-button auth-submit" disabled={busy}>{busy ? "Please wait…" : signup ? "Create account" : "Sign in"}</button>
              <div className="auth-switch">{signup ? "Already have an account?" : "New to Workforce?"} <a href={signup ? "/auth/sign-in" : "/auth/sign-up"}>{signup ? "Sign in" : "Create an account"}</a></div>
            </form>
          )}
          <small className="auth-legal">By continuing, you agree to use the platform responsibly and protect your workspace credentials.</small>
        </section>
      </section>
    </main>
  );
}
