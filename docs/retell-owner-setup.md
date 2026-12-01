# Retell voice integration — platform owner setup

This integration is platform-managed. Workspace customers do not enter Retell API keys, agent IDs, phone-number IDs, or webhook URLs.

## Platform secret

Set the following server-only environment variable in the deployment environment:

- `RETELL_API_KEY`: the Retell API key marked with the **webhook** badge. Do not expose it through a `NEXT_PUBLIC_*` variable or client-side code.

The same key is used by the Retell SDK to verify signed webhook requests. Requests are checked against the raw body and the five-minute timestamp window.

## Retell webhook URLs

After the application has a public HTTPS deployment, configure:

- **Call event webhook:** `https://YOUR_APP_HOST/api/webhooks/retell`
  - Subscribe to `call_started`, `call_ended`, and `call_analyzed`.
  - This endpoint persists lifecycle events, transcripts, summaries, sentiment, recording URLs and provider cost metadata.
- **Inbound phone-number webhook:** `https://YOUR_APP_HOST/api/webhooks/retell/inbound`
  - Configure this separately on each Retell phone number.
  - The endpoint maps the destination number to exactly one eligible AI Workforce employee and returns the employee's Retell agent ID plus safe per-call variables.
  - Unknown, ambiguous, or non-entitled mappings are rejected rather than routed to another workspace.

## Platform provisioning

For each employee that should handle calls, the platform owner provisions the Retell voice agent and assigns a platform-owned phone number. Store the mapping in that employee's server-side settings:

- `retell_agent_id`
- `retell_from_number`

A number must map to one active employee only. The workspace plan must include `features.voice=true`. Customers only see the provisioned employee and can place calls; they never receive provider credentials or configure webhooks.

## Pre-production verification

1. Confirm the secret exists in the deployment environment.
2. Confirm the call-event and per-number inbound webhook URLs are saved in Retell.
3. Place an inbound test call and confirm the correct workspace employee answers.
4. Place an outbound test call from the workspace voice page.
5. Confirm call status, duration, transcript, summary, sentiment, recording link and `voice_minutes` usage appear in the workspace.
6. Repeat webhook deliveries and verify that each event and usage charge is stored only once.

The additive database change is `src/migrations/20261212_retell_voice_lifecycle.sql`. It has CI migration tests; it has **not** been applied to the production database. Do not enable live routing until the migration has been reviewed and applied through the normal release process.
