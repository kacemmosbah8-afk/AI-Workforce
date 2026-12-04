import SeoLandingPage from "@/components/seo-landing-page";
import { pageMetadata } from "@/lib/seo";
import type { Metadata } from "next";

export const metadata: Metadata = pageMetadata({
  title: "AI for Ecommerce Customer Support and Operations | AI Workforce",
  description: "Explore AI-assisted ecommerce workflows for customer questions, order support, sales follow-up and team operations.",
  path: "/ai-ecommerce/page.tsx",
  keywords: ["AI for ecommerce","AI customer service for ecommerce","ecommerce automation software","AI sales agent for online stores"],
});

export default function Page() {
  return <SeoLandingPage
    eyebrow="AI FOR ECOMMERCE"
    title="Keep ecommerce conversations, customers and operations connected."
    intro="AI Workforce helps online businesses organize customer support, CRM follow-up and operational workflows in one workspace, with people in control of important order decisions."
    benefits={[{"title":"Customer conversations","description":"Bring support conversations into a shared workspace with customer context."},{"title":"Sales pipeline visibility","description":"Track leads and opportunities alongside customer interactions."},{"title":"Safer operations","description":"Use approval boundaries for actions that should not happen without a person reviewing them."}]}
    useCases={["Connect customer conversations with CRM contacts and deals.","Coordinate follow-up tasks after customer enquiries.","Use inventory and order workflows where configured and verified.","Escalate refunds, cancellations and exceptions for human review."]}
    faqs={[{"question":"Is AI Workforce an ecommerce platform?","answer":"No. It is a workforce and business-operations layer that can support ecommerce customer and sales workflows."},{"question":"Can it automatically issue refunds?","answer":"Sensitive actions should remain behind explicit approval controls; capabilities depend on the configured workflow and integration."},{"question":"Will it work with my store?","answer":"Specific store integrations must be confirmed. The platform should not be treated as connected until the integration has completed a real verification flow."}]}
  />;
}
