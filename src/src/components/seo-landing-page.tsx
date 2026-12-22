import Link from "next/link";

type SeoLandingPageProps = {
  eyebrow: string;
  title: string;
  intro: string;
  benefits: { title: string; description: string }[];
  useCases: string[];
  faqs: { question: string; answer: string }[];
};

export default function SeoLandingPage({ eyebrow, title, intro, benefits, useCases, faqs }: SeoLandingPageProps) {
  const faqSchema = {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    mainEntity: faqs.map((faq) => ({
      "@type": "Question",
      name: faq.question,
      acceptedAnswer: { "@type": "Answer", text: faq.answer },
    })),
  };
  const faqJson = JSON.stringify(faqSchema).replace(/</g, "\\u003c");

  return (
    <main className="marketing-page">
      <nav className="marketing-nav" aria-label="Main navigation">
        <Link className="brand" href="/"><span className="brand-mark">W</span><span>workforce<span className="brand-dot">.</span></span></Link>
        <div><Link href="/ai-employee-platform">Platform</Link><Link href="/ai-customer-service">Customer service</Link><Link href="/resources">Resources</Link><Link href="/auth/sign-in">Sign in</Link><Link className="primary-button" href="/auth/sign-up">Get started</Link></div>
      </nav>
      <header className="marketing-hero">
        <div className="eyebrow">{eyebrow}</div>
        <h1>{title}</h1>
        <p>{intro}</p>
        <div className="hero-actions"><Link className="primary-button" href="/auth/sign-up">Create your workspace</Link><Link className="secondary-button" href="/ai-employee-platform">Explore the platform</Link></div>
      </header>
      <section className="marketing-grid" aria-label="Key benefits">
        {benefits.map((benefit, index) => <article key={benefit.title}><span>0{index + 1}</span><h2>{benefit.title}</h2><p>{benefit.description}</p></article>)}
      </section>
      <section className="seo-content-section">
        <div className="eyebrow">BUILT FOR REAL BUSINESS WORK</div>
        <h2>What your AI workforce can help with</h2>
        <ul>{useCases.map((item) => <li key={item}>{item}</li>)}</ul>
      </section>
      <section className="seo-faq">
        <div className="eyebrow">COMMON QUESTIONS</div>
        <h2>Frequently asked questions</h2>
        {faqs.map((faq) => <article key={faq.question}><h3>{faq.question}</h3><p>{faq.answer}</p></article>)}
      </section>
      <footer className="seo-footer"><Link className="brand" href="/"><span className="brand-mark">W</span><span>workforce<span className="brand-dot">.</span></span></Link><div><Link href="/ai-employee-platform">AI employee platform</Link><Link href="/ai-customer-service">AI customer service</Link><Link href="/ai-receptionist">AI receptionist</Link><Link href="/ai-appointment-booking">AI appointment booking</Link><Link href="/whatsapp-ai">WhatsApp AI</Link><Link href="/ai-ecommerce">AI for ecommerce</Link><Link href="/ai-sales-automation">AI sales automation</Link><Link href="/ai-phone-agent">AI phone agents</Link><Link href="/resources">Guides & resources</Link></div><small>AI Workforce helps teams coordinate AI-assisted business workflows while keeping people in control.</small></footer>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: faqJson }} />
    </main>
  );
}
