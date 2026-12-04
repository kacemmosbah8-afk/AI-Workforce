import Link from "next/link";
import { pageMetadata } from "@/lib/seo";
import type { Metadata } from "next";

export const metadata: Metadata = pageMetadata({
  title: "AI Employees for Business",
  description: "Create and coordinate AI employees for customer support, sales follow-up and business operations in one connected workspace.",
  path: "/",
  keywords: ["AI workforce platform", "AI employees for business", "AI agents for business", "AI employee software"],
});

export default function HomePage() {
  return (
    <main className="marketing-page">
      <nav className="marketing-nav" aria-label="Main navigation">
        <Link className="brand" href="/"><span className="brand-mark">W</span><span>workforce<span className="brand-dot">.</span></span></Link>
        <div><Link href="/ai-employee-platform">Platform</Link><Link href="/ai-customer-service">Customer service</Link><Link href="/ai-ecommerce">Ecommerce</Link><Link href="/resources">Resources</Link><Link href="/auth/sign-in">Sign in</Link><Link className="primary-button" href="/auth/sign-up">Get started</Link></div>
      </nav>
      <header className="marketing-hero">
        <div className="eyebrow">THE AI WORKFORCE PLATFORM</div>
        <h1>Give your business a team that works with you.</h1>
        <p>Coordinate AI employees for customer conversations, sales follow-up and everyday operations from one connected workspace. Keep your people in control of important decisions.</p>
        <div className="hero-actions"><Link className="primary-button" href="/auth/sign-up">Create your workspace</Link><Link className="secondary-button" href="/ai-employee-platform">Explore the platform</Link></div>
        <div className="hero-footnote">AI EMPLOYEES · SHARED CONTEXT · HUMAN OVERSIGHT</div>
      </header>
      <section className="marketing-grid" aria-label="Platform capabilities">
        <article><span>01 / CUSTOMER EXPERIENCE</span><h2>Help customers without losing the human touch.</h2><p>Bring conversations together, support AI-assisted replies and make it easy for a person to take over when needed.</p></article>
        <article><span>02 / SALES OPERATIONS</span><h2>Keep leads and opportunities moving.</h2><p>Organize contacts, manage your pipeline and connect follow-up tasks to the work your team already does.</p></article>
        <article><span>03 / BUSINESS WORKFLOWS</span><h2>Coordinate work in one place.</h2><p>Connect employees, workflows and business context with visibility into activity, approvals and outcomes.</p></article>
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
      <footer className="seo-footer"><Link className="brand" href="/"><span className="brand-mark">W</span><span>workforce<span className="brand-dot">.</span></span></Link><div><Link href="/ai-employee-platform">AI employee platform</Link><Link href="/ai-customer-service">AI customer service</Link><Link href="/ai-ecommerce">AI for ecommerce</Link><Link href="/ai-sales-automation">AI sales automation</Link><Link href="/ai-phone-agent">AI phone agents</Link><Link href="/resources">Guides & resources</Link></div><small>AI Workforce — one workspace for a coordinated AI team.</small></footer>
    </main>
  );
}
