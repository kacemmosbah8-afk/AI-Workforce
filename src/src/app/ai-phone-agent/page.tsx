import SeoLandingPage from "@/components/seo-landing-page";
import { pageMetadata } from "@/lib/seo";
import type { Metadata } from "next";

export const metadata: Metadata = pageMetadata({
  title: "AI Phone Agent for Business Calls | AI Workforce",
  description: "Explore AI voice-agent workflows for business calls, call summaries and supervised customer follow-up with AI Workforce.",
  path: "/ai-phone-agent/page.tsx",
  keywords: ["AI phone agent","AI voice agent for business","AI phone answering service","AI receptionist software"],
});

export default function Page() {
  return <SeoLandingPage
    eyebrow="AI VOICE AGENTS"
    title="Give business calls a clear place in your AI workforce."
    intro="Connect voice workflows with your AI employees and workspace context. Review call activity and summaries while keeping provider setup, quotas and call controls explicit."
    benefits={[{"title":"Call activity in context","description":"Keep voice interactions connected to employees and customer records."},{"title":"Summaries and outcomes","description":"Review analyzed call information when the voice provider returns it."},{"title":"Usage-aware controls","description":"Track voice usage and reserve allowance before starting outbound calls."}]}
    useCases={["Configure a voice employee with a supported voice provider.","Review call status, duration and available analysis.","Connect caller context to workspace contacts.","Verify provider-side duration and usage limits before production launch."]}
    faqs={[{"question":"Does AI Workforce answer calls automatically?","answer":"Voice workflows are supported through a provider integration, but live availability requires owner configuration, an eligible phone number and successful end-to-end tests."},{"question":"Can it summarize calls?","answer":"Call analysis and transcript data can be stored when supplied by the voice provider."},{"question":"Are voice minutes unlimited?","answer":"No. Voice usage is quota-controlled and provider charges must be considered separately."}]}
  />;
}
