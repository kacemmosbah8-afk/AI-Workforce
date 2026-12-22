# Paddle owner setup — card-required trial and recurring plans

Paddle checkout stays disabled until the platform owner has completed merchant onboarding and verified that Paddle can onboard the legal entity, collect customer payments, and pay out to the selected bank account.

## Price catalog

Create one recurring product price for each supported plan and billing interval:

| Environment variable | Recurrence | Trial |
|---|---|---|
| `PADDLE_PRICE_STARTER` | Every month | 7-day free, payment method required |
| `PADDLE_PRICE_PRO` | Every month | 7-day free, payment method required |
| `PADDLE_PRICE_BUSINESS` | Every month | 7-day free, payment method required |
| `PADDLE_PRICE_STARTER_ANNUAL` | Every year | 7-day free, payment method required |
| `PADDLE_PRICE_PRO_ANNUAL` | Every year | 7-day free, payment method required |
| `PADDLE_PRICE_BUSINESS_ANNUAL` | Every year | 7-day free, payment method required |

For every price:
- Use a recurring billing cycle with frequency 1 and the matching month/year interval.
- Set `trial_period.interval = day` and `trial_period.frequency = 7`.
- Keep `trial_period.requires_payment_method = true`.
- Leave `trial_period.unit_price` empty/null for a free trial.
- Set the recurring base price to the approved plan amount in USD.
- Do not configure cardless or paid trials for this launch flow.

The application fetches and validates each configured Paddle price before enabling checkout. It will refuse checkout if the interval, seven-day trial, card requirement, or free-trial configuration does not match.

## Webhooks and environment

- Webhook destination: `/api/webhooks/paddle`.
- Subscribe to subscription lifecycle events, including `subscription.created`, `subscription.trialing`, `subscription.activated`, `subscription.updated`, `subscription.past_due`, `subscription.canceled`, `subscription.paused`, and `subscription.resumed`.
- Subscribe to transaction events used for payment history and reconciliation, including `transaction.completed`, `transaction.paid`, `transaction.payment_failed`, `transaction.past_due`, and `transaction.updated`.
- Configure `PADDLE_API_KEY`, `PADDLE_CLIENT_TOKEN`, `PADDLE_WEBHOOK_SECRET`, and the six price IDs.
- Test with Paddle sandbox first. Production stays disabled until onboarding, card collection, trial conversion, cancellations, failed payments, and webhook replay have all been verified.

The customer-facing page discloses the seven-day free trial, the selected recurring interval, and the renewal amount returned by Paddle. Paddle Checkout collects the payment method; AI Workforce does not handle raw card details.
