import SeoLandingPage from "@/components/seo-landing-page";
import { pageMetadata } from "@/lib/seo";
import type { Metadata } from "next";

export const metadata: Metadata = pageMetadata({
  title: "WhatsApp AI for Business Customer Support and Sales",
  description: "Explore WhatsApp business conversation workflows connected to customer records, AI-assisted support and supervised sales follow-up.",
  path: "/whatsapp-ai",
  keywords: ["WhatsApp AI for business", "WhatsApp customer service automation", "WhatsApp AI chatbot", "WhatsApp sales automation"],
});

export default function Page() {
  return <SeoLandingPage
    eyebrow="WHATSAPP AI FOR BUSINESS"
    title="Make WhatsApp conversations part of your business workflow."
    intro="Connect WhatsApp enquiries with customer context, CRM activity and supervised follow-up in one workspace. Live messaging requires the business account authorization and provider configuration to be completed."
    benefits={[
      { title: "Shared customer context", description: "Keep connected conversations associated with workspace contacts and relevant activity." },
      { title: "AI-assisted support", description: "Use approved business knowledge and defined response boundaries for routine enquiries." },
      { title: "Human handoff", description: "Give teammates a clear way to take ownership when a request needs judgment or a personal response." },
    ]}
    useCases={[
      "Organize WhatsApp customer enquiries in a shared workspace after channel authorization.",
      "Assist with routine questions using configured business knowledge.",
      "Connect conversations with CRM records, order or appointment workflows where available.",
      "Review delivery and webhook status after the live Meta integration passes verification.",
    ]}
    faqs={[
      { question: "Do customers need their own Meta API keys?", answer: "The intended onboarding is guided and avoids asking customers to manage technical credentials. WhatsApp business authorization is still required through the supported provider flow." },
      { question: "Is WhatsApp messaging live by default?", answer: "No. A business account must complete authorization and the webhook, sending and delivery-status flows must be verified before the channel is considered live." },
      { question: "Can WhatsApp AI update CRM records?", answer: "The platform is designed to connect conversations and CRM workflows. Each action depends on the configured tools, permissions and successful execution." },
    ]}
  />;
}
