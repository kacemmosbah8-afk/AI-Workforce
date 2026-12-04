import SeoLandingPage from "@/components/seo-landing-page";
import { pageMetadata } from "@/lib/seo";
import type { Metadata } from "next";

export const metadata: Metadata = pageMetadata({
  title: "AI Sales Automation Software and AI Sales Agents | AI Workforce",
  description: "Coordinate AI-assisted lead follow-up, CRM deal tracking and sales workflows in one business workspace.",
  path: "/ai-sales-automation/page.tsx",
  keywords: ["AI sales automation software","AI sales assistant","AI sales agent","sales workflow automation"],
});

export default function Page() {
  return <SeoLandingPage
    eyebrow="AI SALES AUTOMATION"
    title="Turn customer interest into a clear, trackable sales process."
    intro="Connect conversations, customer records, opportunity stages and follow-up tasks. AI Workforce gives sales teams a shared operating space for AI-assisted work and human decisions."
    benefits={[{"title":"Keep opportunities visible","description":"Manage deals through a pipeline with ownership, stages and expected value."},{"title":"Follow up consistently","description":"Connect CRM events to workflow actions and assigned tasks."},{"title":"Review before acting","description":"Keep sensitive customer and commercial actions under team control."}]}
    useCases={["Capture and organize customer contacts.","Track deals across a configurable sales pipeline.","Trigger follow-up workflows from opportunity events.","Measure pipeline activity and weighted forecast by currency."]}
    faqs={[{"question":"What is AI sales automation?","answer":"It uses software and AI to support repeatable sales tasks such as lead organization, follow-up and pipeline administration."},{"question":"Can AI close deals on its own?","answer":"AI can assist with defined tasks, but commercial commitments and sensitive actions should follow the business's approval policy."},{"question":"Does AI Workforce include CRM?","answer":"The platform includes workspace-scoped contacts and deal pipeline capabilities."}]}
  />;
}
