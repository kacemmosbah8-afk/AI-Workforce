# AI Workforce SEO foundation

## Launch SEO targets

This is a search-intent map, not a claim about verified monthly search volume or keyword difficulty. Validate volumes and country demand in Google Keyword Planner and Search Console before committing paid content budgets.

| Landing page | Primary query | Supporting queries | Intent |
|---|---|---|---|
| / | AI workforce platform | AI employees for business, AI agents for business | Product discovery |
| /ai-employee-platform | AI employee platform | AI employee software, AI workforce software | Commercial |
| /ai-customer-service | AI customer service software | AI customer support automation, AI customer service agent | Commercial |
| /ai-ecommerce | AI for ecommerce | AI customer service for ecommerce, ecommerce automation software | Commercial |
| /ai-sales-automation | AI sales automation software | AI sales assistant, AI sales agent | Commercial |
| /ai-phone-agent | AI phone agent | AI voice agent for business, AI receptionist software | Commercial |

| /resources | AI business automation guides | AI employee guides, AI customer support resources | Informational hub |
| /resources/ai-employees-for-small-business | what are AI employees | AI employees for small business, AI employee software | Informational |
| /resources/customer-support-automation | customer support automation | AI customer support, automate customer service | Informational |
| /resources/ai-agents-vs-ai-employees | AI agents vs AI employees | AI chatbot vs AI agent, business AI automation | Informational |

## Technical implementation

- Public marketing pages are server-rendered and crawlable.
- The root route is a public landing page, not a redirect into the authenticated workspace.
- Page-specific title, description, keyword hints, canonical URL (only when the public base URL is configured), Open Graph and Twitter metadata.
- `/robots.txt` allows public pages and disallows authenticated, platform, API and chat paths.
- `/sitemap.xml` lists only public marketing pages and requires `NEXT_PUBLIC_APP_URL` or `APP_BASE_URL`; no production domain is guessed.
- Authenticated workspace routes are not included in the sitemap.
- FAQ content is visible in HTML; structured FAQ markup is intentionally not emitted as a ranking tactic.
- No keyword stuffing, doorway pages, fake review markup, or fabricated competitor comparisons.

## Owner launch steps

1. Set `NEXT_PUBLIC_APP_URL` to the final HTTPS domain (or `APP_BASE_URL` where appropriate) in Preview and Production separately.
2. Verify domain ownership in Google Search Console and submit `https://YOUR_DOMAIN/sitemap.xml`.
3. Inspect each public route with URL Inspection after the site is deployed.
4. Review Search Console impressions, clicks, CTR and queries weekly.
5. Add original articles and customer case studies only when they contain first-hand information and verified results.
6. Revisit page targeting after collecting real query data; avoid creating multiple pages for the same intent.

## Content integrity

Provider-dependent features are described as dependent on owner configuration and verification. Public pages must be updated if the actual release capability changes. The SEO copy must never imply a live provider connection merely because its API code exists.
