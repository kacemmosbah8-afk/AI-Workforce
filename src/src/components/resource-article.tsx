import Link from "next/link";
import type { ReactNode } from "react";

export type ResourceSection = {
  heading: string;
  paragraphs: string[];
  bullets?: string[];
};

type ResourceArticleProps = {
  category: string;
  title: string;
  summary: string;
  readingTime: string;
  sections: ResourceSection[];
  related: { title: string; href: string }[];
};

function renderParagraph(value: string) {
  const pattern = /<a href='([^']+)'>(.*?)<\/a>/g;
  const nodes: ReactNode[] = [];
  let cursor = 0;
  for (const match of value.matchAll(pattern)) {
    const index = match.index ?? 0;
    if (index > cursor) nodes.push(value.slice(cursor, index));
    nodes.push(<Link key={index} href={match[1]}>{match[2]}</Link>);
    cursor = index + match[0].length;
  }
  if (cursor < value.length) nodes.push(value.slice(cursor));
  return nodes.length ? nodes : value;
}

export function ResourceArticle({ category, title, summary, readingTime, sections, related }: ResourceArticleProps) {
  return (
    <main className="marketing-page resource-page">
      <nav className="marketing-nav" aria-label="Main navigation">
        <Link className="brand" href="/"><span className="brand-mark">W</span><span>workforce<span className="brand-dot">.</span></span></Link>
        <div><Link href="/resources">Resources</Link><Link href="/ai-employee-platform">Platform</Link><Link href="/auth/sign-in">Sign in</Link><Link className="primary-button" href="/auth/sign-up">Get started</Link></div>
      </nav>
      <header className="resource-hero">
        <div className="eyebrow">{category} · {readingTime}</div>
        <h1>{title}</h1>
        <p>{summary}</p>
        <div className="resource-breadcrumb"><Link href="/">Home</Link><span>/</span><Link href="/resources">Resources</Link><span>/</span><span>{category}</span></div>
      </header>
      <article className="resource-body">
        {sections.map((section) => (
          <section key={section.heading}>
            <h2>{section.heading}</h2>
            {section.paragraphs.map((paragraph) => <p key={paragraph}>{renderParagraph(paragraph)}</p>)}
            {section.bullets?.length ? <ul>{section.bullets.map((bullet) => <li key={bullet}>{bullet}</li>)}</ul> : null}
          </section>
        ))}
        <aside className="resource-cta">
          <div className="eyebrow">PUT THE WORKFLOW TOGETHER</div>
          <h2>Explore a connected AI workforce for your business.</h2>
          <p>See how AI employees, shared context, CRM workflows and human oversight fit into one workspace.</p>
          <div className="hero-actions"><Link className="primary-button" href="/auth/sign-up">Create your workspace</Link><Link className="secondary-button" href="/ai-employee-platform">Explore the platform</Link></div>
        </aside>
      </article>
      <section className="resource-related">
        <div className="eyebrow">KEEP EXPLORING</div><h2>Related resources</h2>
        <div>{related.map((item) => <Link key={item.href} href={item.href}>{item.title}<span>Read article →</span></Link>)}</div>
      </section>
      <footer className="seo-footer"><Link className="brand" href="/"><span className="brand-mark">W</span><span>workforce<span className="brand-dot">.</span></span></Link><div><Link href="/ai-employee-platform">AI employee platform</Link><Link href="/ai-customer-service">AI customer service</Link><Link href="/ai-ecommerce">AI for ecommerce</Link><Link href="/ai-sales-automation">AI sales automation</Link><Link href="/resources">Resources</Link></div><small>AI Workforce — one workspace for a coordinated AI team.</small></footer>
    </main>
  );
}
