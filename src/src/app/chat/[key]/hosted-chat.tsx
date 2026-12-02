"use client";

import { useEffect } from "react";

export default function HostedChat({ publicKey }: { publicKey:string }) {
  useEffect(()=>{
    const script=document.createElement("script");
    script.src="/webchat.js";
    script.dataset.key=publicKey;
    script.dataset.mode="full";
    script.dataset.target="#chat-slot";
    script.defer=true;
    document.body.appendChild(script);
    return ()=>{
      script.remove();
      document.querySelectorAll("[data-ai-workforce-chat]").forEach(node=>node.remove());
    };
  },[publicKey]);

  return (
    <main className="hosted-chat-page">
      <header><a href="/" className="hosted-chat-brand"><span>W</span> AI Workforce</a><small>Secure customer support</small></header>
      <section className="hosted-chat-content">
        <div className="hosted-chat-heading"><span className="eyebrow">CUSTOMER SUPPORT</span><h1>How can we help?</h1><p>Start a conversation with our support assistant. A team member can join whenever needed.</p></div>
        <div className="hosted-chat-widget-slot" id="chat-slot"><div className="hosted-chat-loading">Preparing your secure chat…</div></div>
        <footer>Conversations are handled securely by the business you contacted.</footer>
      </section>
    </main>
  );
}
