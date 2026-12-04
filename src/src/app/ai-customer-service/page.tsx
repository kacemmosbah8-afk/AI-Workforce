import SeoLandingPage from "@/components/seo-landing-page";
import { pageMetadata } from "@/lib/seo";
import type { Metadata } from "next";

export const metadata: Metadata = pageMetadata({
  title: "AI Customer Service Software for Business | AI Workforce",
  description: "Manage customer conversations with AI-assisted support, shared inbox workflows and human handoff in AI Workforce.",
  path: "/ai-customer-service/page.tsx",
  keywords: ["AI customer service software","AI customer support automation","AI customer service agent","AI support platform"],
});

export default function Page() {
  return <SeoLandingPage
    eyebrow="AI CUSTOMER SERVICE"
    title="Support every customer conversation with a team that stays connected."
    intro="Bring customer conversations and AI-assisted support workflows into one place. Give your team context, visibility and a clear path to take over whenever a person is needed."
    benefits={[{"title":"Shared conversation context","description":"Keep customer details and conversation history available to the team."},{"title":"Human handoff built in","description":"Escalate conversations instead of leaving customers stuck with an automated response."},{"title":"Connected business workflows","description":"Link conversations with CRM follow-up, tasks and appointments."}]}
    useCases={["Organize conversations in a shared inbox.","Use AI-assisted replies where the channel is connected and verified.","Transfer conversations to a human teammate.","Connect support outcomes to customer records and follow-up work."]}
    faqs={[{"question":"Does AI replace my support team?","answer":"No. AI can assist with repetitive questions and workflows while people handle exceptions, judgment and sensitive requests."},{"question":"Which channels are supported?","answer":"The platform has channel foundations for WhatsApp, Instagram, email, website chat and voice. Live provider availability depends on credentials, authorization and end-to-end verification."},{"question":"Can I review conversations?","answer":"The unified inbox is designed to give teams conversation history and handoff visibility."}]}
  />;
}
