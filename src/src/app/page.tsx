import Link from "next/link";
import { pageMetadata } from "@/lib/seo";
import type { Metadata } from "next";

export const metadata: Metadata = pageMetadata({
  title: "AI Workforce Platform for Customer Support, Sales and Operations",
  description: "Coordinate AI employees for customer support, receptionist workflows, appointment enquiries, WhatsApp conversations, sales follow-up and business operations.",
  path: "/",
  keywords: ["AI workforce platform", "AI employees for business", "AI employee software", "business AI automation"],
});

export default function HomePage() {
  return (
    <main className="marketing-page">
      <nav className="marketing-nav" aria-label="Main navigation">
        <Link className="brand" href="/"><span className="brand-mark">W</span><span>workforce<span className="brand-dot">.</span></span></Link>
        <div className="marketing-desktop-links"><Link href="/ai-employee-platform">Platform</Link><Link href="/ai-customer-service">Customer service</Link><Link href="/ai-receptionist">Receptionist</Link><Link href="/resources">Resources</Link></div>
        <div className="marketing-nav-actions"><Link href="/auth/sign-in">Sign in</Link><Link className="primary-button" href="/auth/sign-up">Get started</Link></div>
        <details className="marketing-mobile-menu"><summary>Menu</summary><div><Link href="/ai-employee-platform">Platform</Link><Link href="/ai-customer-service">Customer service</Link><Link href="/ai-receptionist">Receptionist</Link><Link href="/resources">Resources</Link><Link href="/auth/sign-in">Sign in</Link></div></details>
      </nav>
      <header className="marketing-hero">
        <div className="hero-copy">
          <div className="eyebrow">THE AI WORKFORCE PLATFORM</div>
          <h1>Build a team that works with you.</h1>
          <p>Coordinate AI employees for customer conversations, sales follow-up and everyday operations in one connected workspace.</p>
          <div className="hero-actions"><Link className="primary-button" href="/auth/sign-up">Create your workspace</Link><Link className="secondary-button" href="/ai-employee-platform">Explore the platform</Link></div>
          <div className="hero-footnote">SHARED CONTEXT · HUMAN OVERSIGHT</div>
        </div>
        <div className="hero-workspace" aria-label="Illustration of a connected AI workforce">
          <div className="hero-workspace-bar"><span className="hero-workspace-dot"/> WORKSPACE / TEAM <span className="hero-preview-label">PRODUCT PREVIEW</span></div>
          <div className="hero-workspace-body">
            <div className="hero-workspace-title">Operations workspace</div>
            <p>Connected roles, shared context, human oversight.</p>
            <div className="hero-flow-label">AI EMPLOYEES</div>
            <div className="hero-role"><span>CS</span><div><b>Customer support</b><small>Conversations &amp; handoff</small></div><i aria-hidden="true">↗</i></div>
            <div className="hero-role"><span>SA</span><div><b>Sales assistant</b><small>Leads &amp; follow-up</small></div><i aria-hidden="true">↗</i></div>
            <div className="hero-role"><span>OP</span><div><b>Operations</b><small>Tasks &amp; workflows</small></div><i aria-hidden="true">↗</i></div>
            <div className="hero-context"><span>●</span> Shared business context <small>Human oversight</small></div>
          </div>
        </div>
      </header>
      <section className="marketing-grid" aria-label="Platform capabilities">
        <article><span>01 / CUSTOMER EXPERIENCE</span><h2>Help customers without losing the human touch.</h2><p>Bring conversations together, support AI-assisted replies and make it easy for a person to take over when needed.</p></article>
        <article><span>02 / SALES OPERATIONS</span><h2>Keep leads and opportunities moving.</h2><p>Organize contacts, manage your pipeline and connect follow-up tasks to the work your team already does.</p></article>
        <article><span>03 / BUSINESS WORKFLOWS</span><h2>Coordinate work in one place.</h2><p>Connect employees, workflows and business context with visibility into activity, approvals and outcomes.</p></article>
      </section>
      <section className="workforce-journey" aria-labelledby="journey-title">
        <div className="journey-intro">
          <div className="eyebrow">HOW WORK FLOWS</div>
          <h2 id="journey-title">From conversation to action.</h2>
          <p>Keep the customer, the employee and the next step connected across your workspace.</p>
        </div>
        <div className="journey-steps">
          <article><span className="journey-number">01</span><div><h3>Receive</h3><p>Bring enquiries from connected channels into a shared inbox.</p></div></article>
          <article><span className="journey-number">02</span><div><h3>Coordinate</h3><p>Give AI employees relevant business context and a clear role.</p></div></article>
          <article><span className="journey-number">03</span><div><h3>Follow through</h3><p>Track tasks, appointments and handoffs with human oversight.</p></div></article>
        </div>
      </section>
      <section className="seo-content-section">
        <div className="eyebrow">SOLVE A BUSINESS PROBLEM</div><h2>Explore AI workflows by what you need to get done</h2>
        <ul>
          <li><Link href="/ai-customer-service">AI customer service software</Link> — organize support conversations and human handoff.</li>
          <li><Link href="/ai-receptionist">AI receptionist</Link> — manage enquiries and route the next action.</li>
          <li><Link href="/ai-appointment-booking">AI appointment booking</Link> — coordinate booking requests and scheduling workflows.</li>
          <li><Link href="/whatsapp-ai">WhatsApp AI for business</Link> — connect messaging with customer context and follow-up.</li>
          <li><Link href="/ai-sales-automation">AI sales automation</Link> — organize leads, CRM activity and follow-up.</li>
          <li><Link href="/ai-phone-agent">AI phone agents</Link> — explore supervised voice workflows for business calls.</li>
          <li><Link href="/ai-ecommerce">AI for ecommerce</Link> — connect customer support and operational workflows.</li>
        </ul>
      </section>
      <section className="seo-content-section">
        <div className="eyebrow">ONE CONNECTED WORKSPACE</div><h2>AI employees for the work behind your business</h2>
        <ul><li>Customer support and shared conversation inbox</li><li>Sales follow-up and CRM pipeline management</li><li>Workflow automation with human approval controls</li><li>Appointments, tasks and business operations</li><li>Voice and messaging integrations when provider setup is complete</li><li>Usage visibility and workspace-level administration</li></ul>
      </section>
      <section className="seo-faq"><div className="eyebrow">FAQ</div><h2>Questions about AI Workforce</h2>
        <article><h3>What is AI Workforce?</h3><p>AI Workforce is a business platform for creating and coordinating AI employees across customer-facing and operational workflows.</p></article>
        <article><h3>Do customers need to configure APIs?</h3><p>The product is designed so customers can sign up and use guided onboarding. Some channels still require authorization of the customer’s business account through the provider.</p></article>
        <article><h3>Can a person take over a conversation?</h3><p>Yes. Human handoff is a core product principle, and important actions can be routed for approval rather than executed automatically.</p></article>
      </section>
      <footer className="seo-footer"><Link className="brand" href="/"><span className="brand-mark">W</span><span>workforce<span className="brand-dot">.</span></span></Link><div><Link href="/ai-employee-platform">AI employee platform</Link><Link href="/ai-customer-service">AI customer service</Link><Link href="/ai-receptionist">AI receptionist</Link><Link href="/ai-appointment-booking">AI appointment booking</Link><Link href="/whatsapp-ai">WhatsApp AI</Link><Link href="/ai-ecommerce">AI for ecommerce</Link><Link href="/ai-sales-automation">AI sales automation</Link><Link href="/ai-phone-agent">AI phone agents</Link><Link href="/resources">Guides & resources</Link></div><small>AI Workforce — one workspace for a coordinated AI team.</small></footer>
    </main>
  );
}
