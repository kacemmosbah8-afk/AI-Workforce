import { ResourceArticle } from "@/components/resource-article";
import { pageMetadata } from "@/lib/seo";
import type { Metadata } from "next";

export const metadata: Metadata = pageMetadata({
  title: "How to Automate Customer Support Without Losing the Human Touch",
  description: "A practical guide to customer support automation: knowledge quality, conversation triage, human handoff, shared inboxes and useful metrics.",
  path: "/resources/customer-support-automation",
  keywords: ["customer support automation", "AI customer support", "automate customer service", "AI customer service software"],
});

export default function ArticlePage() {
  return <ResourceArticle
    category="CUSTOMER SUPPORT"
    title="How to automate customer support without losing the human touch"
    summary="Good customer support automation removes repetitive work without trapping customers in a bot loop. The goal is faster, more consistent help with a clear path to a person whenever context, judgment or accountability is needed."
    readingTime="8 MIN READ"
    sections={[
      { heading: "Map the support journey before automating it", paragraphs: [
        "List the reasons customers contact your business, how often each reason appears and what information is needed to resolve it. Separate straightforward questions from requests involving money, account access, delivery exceptions, complaints or personal judgment.",
        "This map helps identify where automation can safely assist and where it should collect context before transferring the conversation to a teammate."
      ]},
      { heading: "Build a knowledge source that can be trusted", paragraphs: [
        "An AI assistant is only as useful as the information it can retrieve. Create a maintained source of truth for policies, product details, delivery rules, troubleshooting steps and frequently changing information.",
        "Give every document an owner and review date. Remove obsolete versions, restrict access to private material and make it possible to trace an answer to the source used. If the system cannot find a reliable answer, it should say so and escalate rather than invent a policy."
      ]},
      { heading: "Use triage and human handoff deliberately", paragraphs: [
        "A support workflow can identify the topic, urgency and customer record, then route the conversation to the right queue. It can draft a reply or answer a well-supported routine question. It should also recognize when a customer asks for a person or when confidence is insufficient.",
        "Handoff must be operational, not just a sentence saying 'I'll connect you'. The AI should stop sending automated replies while a human owns the conversation, and the teammate should receive the relevant history and reason for escalation."
      ], bullets: [
        "Escalate payment disputes, refunds and cancellations according to company policy.",
        "Escalate safety, legal, privacy and account-security concerns.",
        "Escalate repeated misunderstanding or explicit requests for a human.",
        "Preserve the conversation history and clearly show who owns the next action."
      ]},
      { heading: "Connect support to the rest of the business", paragraphs: [
        "Support teams often need more than a messaging tool. A customer enquiry may need a CRM note, a task, an appointment or an order-status lookup. Integrations should use narrowly scoped permissions and validate the result before telling the customer that an action succeeded.",
        "For example, an assistant can prepare a follow-up task after a complaint. If it cannot verify that the task was saved, it should not claim that the team has been notified."
      ]},
      { heading: "Measure quality, not automation volume", paragraphs: [
        "Useful metrics include first response time, resolution time, reopen rate, escalation rate, customer satisfaction and the percentage of answers supported by approved knowledge. Review a sample of resolved conversations and all high-impact failures.",
        "A high automated-resolution rate is not automatically good. It can hide incorrect answers or customers who give up. Pair automation metrics with outcome and quality checks."
      ]},
      { heading: "Roll out in controlled stages", paragraphs: [
        "Begin with internal testing and a small set of low-risk intents. Compare suggested answers with human replies, test edge cases and confirm that handoff works under load. Expand to additional topics only when quality remains acceptable.",
        "AI Workforce is being built to connect shared conversations, AI-assisted support, customer records and supervised workflows. Learn more about the <a href='/ai-customer-service'>AI customer service capabilities</a> and the wider <a href='/ai-employee-platform'>AI employee platform</a>."
      ]}
    ]}
    related={[
      { title: "What are AI employees? A practical guide for small businesses", href: "/resources/ai-employees-for-small-business" },
      { title: "AI agents vs. AI employees: what should a business choose?", href: "/resources/ai-agents-vs-ai-employees" }
    ]}
  />;
}
