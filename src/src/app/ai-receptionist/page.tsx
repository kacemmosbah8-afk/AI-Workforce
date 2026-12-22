import SeoLandingPage from "@/components/seo-landing-page";
import { pageMetadata } from "@/lib/seo";
import type { Metadata } from "next";

export const metadata: Metadata = pageMetadata({
  title: "AI Receptionist Software for Small Businesses",
  description: "Explore supervised AI receptionist workflows for customer enquiries, call handling and follow-up in one business workspace.",
  path: "/ai-receptionist",
  keywords: ["AI receptionist software", "virtual receptionist for small business", "AI receptionist for service businesses", "automated customer enquiries"],
});

export default function Page() {
  return <SeoLandingPage
    eyebrow="AI RECEPTIONIST"
    title="Give every customer enquiry a clear next step."
    intro="Coordinate receptionist-style workflows with customer context, follow-up tasks and human handoff. AI Workforce is designed to help teams organize incoming enquiries without pretending every channel is live before its provider is connected."
    benefits={[
      { title: "Keep enquiries organized", description: "Bring customer conversations and contact details into a shared workspace when the relevant channel is connected." },
      { title: "Route requests responsibly", description: "Collect the details a teammate needs and escalate requests that require human judgment." },
      { title: "Connect the next action", description: "Link enquiries to CRM records, tasks and appointment workflows where those capabilities are configured." },
    ]}
    useCases={[
      "Collect a caller or visitor's reason for contacting the business.",
      "Provide approved business information from configured knowledge sources.",
      "Prepare follow-up tasks and preserve customer context for a teammate.",
      "Connect voice answering only after a supported provider and phone number pass end-to-end verification.",
    ]}
    faqs={[
      { question: "Can an AI receptionist answer phone calls?", answer: "AI Workforce has voice-agent foundations, but live call answering requires owner configuration, an eligible phone number and successful provider testing." },
      { question: "Can it book appointments?", answer: "Appointment workflows can be connected where calendar availability and booking permissions are configured and verified. Do not treat an unconnected calendar as live." },
      { question: "Can a person take over?", answer: "Human handoff is a core product principle. Requests that need judgment or approval should be routed to a teammate." },
    ]}
  />;
}
