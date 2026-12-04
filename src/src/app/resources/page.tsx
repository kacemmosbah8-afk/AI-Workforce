import Link from "next/link";
import { pageMetadata } from "@/lib/seo";
import type { Metadata } from "next";

export const metadata: Metadata = pageMetadata({
  title: "AI Business Automation Resources and Guides",
  description: "Practical guides to AI employees, customer support automation and connected business workflows.",
  path: "/resources",
  keywords: ["AI business automation guides", "AI employee guides", "AI customer support resources"],
});

const articles = [
  { category: "AI EMPLOYEES", title: "What are AI employees? A practical guide for small businesses", description: "Understand how role-based AI employees differ from a basic chatbot, where they help and where human oversight matters.", href: "/resources/ai-employees-for-small-business", time: "7 min read" },
  { category: "CUSTOMER SUPPORT", title: "How to automate customer support without losing the human touch", description: "A practical framework for triage, knowledge, escalation, shared inboxes and measuring support quality.", href: "/resources/customer-support-automation", time: "8 min read" },
  { category: "AI STRATEGY", title: "AI agents vs. AI employees: what should a business choose?", description: "Compare single-purpose agents, chatbots and coordinated AI employee workflows before choosing software.", href: "/resources/ai-agents-vs-ai-employees", time: "6 min read" },
];

export default function ResourcesPage() {
  return (
    <main className="marketing-page resource-index">
      <nav className="marketing-nav" aria-label="Main navigation">
        <Link className="brand" href="/"><span className="brand-mark">W</span><span>workforce<span className="brand-dot">.</span></span></Link>
        <div><Link href="/ai-employee-platform">Platform</Link><Link href="/ai-customer-service">Customer service</Link><Link href="/auth/sign-in">Sign in</Link><Link className="primary-button" href="/auth/sign-up">Get started</Link></div>
      </nav>
      <header className="resource-hero">
        <div className="eyebrow">THE AI WORKFORCE FIELD GUIDE</div>
        <h1>Practical guides for putting AI to work.</h1>
        <p>Clear explanations for business owners evaluating AI employees, customer support automation and connected workflows. No inflated promises—just the decisions, safeguards and processes worth understanding.</p>
      </header>
      <section className="resource-cards">
        {articles.map((article) => <article key={article.href}><div className="eyebrow">{article.category} · {article.time}</div><h2><Link href={article.href}>{article.title}</Link></h2><p>{article.description}</p><Link className="resource-read" href={article.href}>Read guide →</Link></article>)}
      </section>
      <section className="resource-cta resource-index-cta"><div className="eyebrow">EXPLORE THE PLATFORM</div><h2>One workspace for AI employees and business workflows.</h2><p>Discover the product capabilities and the controls designed to keep people in charge.</p><Link className="primary-button" href="/ai-employee-platform">Explore AI Workforce</Link></section>
      <footer className="seo-footer"><Link className="brand" href="/"><span className="brand-mark">W</span><span>workforce<span className="brand-dot">.</span></span></Link><div><Link href="/ai-employee-platform">AI employee platform</Link><Link href="/ai-customer-service">AI customer service</Link><Link href="/ai-ecommerce">AI for ecommerce</Link><Link href="/ai-sales-automation">AI sales automation</Link></div><small>AI Workforce — one workspace for a coordinated AI team.</small></footer>
    </main>
  );
}
