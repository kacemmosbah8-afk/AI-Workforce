import SeoLandingPage from "@/components/seo-landing-page";
import { pageMetadata } from "@/lib/seo";
import type { Metadata } from "next";

export const metadata: Metadata = pageMetadata({
  title: "AI Employee Platform for Business | AI Workforce",
  description: "Create and coordinate AI employees for customer support, sales follow-up and business operations in one workspace.",
  path: "/ai-employee-platform/page.tsx",
  keywords: ["AI employee platform","AI employees for business","AI workforce software","AI agents for business"],
});

export default function Page() {
  return <SeoLandingPage
    eyebrow="AI EMPLOYEE PLATFORM"
    title="Build a coordinated AI team for your business."
    intro="AI Workforce brings AI employees, shared business context, workflows and human oversight into one workspace—so teams can automate useful work without losing visibility or control."
    benefits={[{"title":"One team, shared context","description":"Coordinate role-based AI employees around the same workspace, customers and business processes."},{"title":"People stay in control","description":"Use approval gates and human handoff for sensitive actions and conversations."},{"title":"Workflows with visibility","description":"Connect customer interactions to CRM activity, tasks and operational workflows."}]}
    useCases={["Create role-based AI employees for support, sales and reception workflows.","Coordinate work across a shared inbox and CRM.","Route sensitive actions for human review.","Track activity and usage from a connected workspace."]}
    faqs={[{"question":"What is an AI employee platform?","answer":"It is software for configuring and coordinating AI agents around defined business roles, tools, permissions and outcomes."},{"question":"Can AI employees work together?","answer":"AI Workforce is designed for supervised delegation and shared context, with clear boundaries for which employee can perform customer-facing actions."},{"question":"Do I need to manage servers or webhooks?","answer":"The customer experience is designed around guided onboarding. Provider authorization may still be required for channels owned by the business."}]}
  />;
}
