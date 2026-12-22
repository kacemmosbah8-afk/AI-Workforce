import SeoLandingPage from "@/components/seo-landing-page";
import { pageMetadata } from "@/lib/seo";
import type { Metadata } from "next";

export const metadata: Metadata = pageMetadata({
  title: "AI Appointment Booking Software for Service Businesses",
  description: "Explore AI-assisted appointment workflows for enquiries, scheduling coordination, reminders and human-supervised booking operations.",
  path: "/ai-appointment-booking",
  keywords: ["AI appointment booking software", "automated appointment scheduling", "AI booking assistant", "appointment management for small business"],
});

export default function Page() {
  return <SeoLandingPage
    eyebrow="AI APPOINTMENT BOOKING"
    title="Turn appointment enquiries into an organized booking workflow."
    intro="Connect customer conversations with appointment records, follow-up tasks and team visibility. AI Workforce is designed for supervised scheduling workflows—not unverified promises of automatic calendar access."
    benefits={[
      { title: "Capture booking requirements", description: "Organize service type, preferred time and customer details before a booking decision." },
      { title: "Keep the team in sync", description: "Connect appointment activity with customer records and shared operational context." },
      { title: "Keep control of availability", description: "Use approved calendar connections and explicit booking rules before confirming a time to a customer." },
    ]}
    useCases={[
      "Collect appointment requests from connected customer channels.",
      "Prepare booking details for staff review or configured scheduling tools.",
      "Keep appointment records connected to customer activity.",
      "Coordinate reminders and follow-ups only when the required scheduler and delivery channel are configured.",
    ]}
    faqs={[
      { question: "Does AI Workforce automatically book appointments?", answer: "Booking can be automated only when a supported calendar or scheduling integration is configured, permissions are granted and the complete booking flow has been tested." },
      { question: "Can it prevent double bookings?", answer: "A connected scheduling workflow must check live availability and handle concurrent booking attempts. This must be verified with the chosen calendar integration." },
      { question: "Can staff approve bookings?", answer: "The product is designed to keep people involved in important decisions and can use supervised workflow steps where configured." },
    ]}
  />;
}
