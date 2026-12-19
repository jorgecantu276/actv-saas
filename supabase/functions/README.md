# ACTV Stripe pilot operations

The Edge Functions use the same ACTV Postgres accounting model for Stripe Elements, existing hosted Checkout
sessions and an eligible connected-account Terminal reader. New public purchases use Elements on the race page
and a direct MXN card PaymentIntent in the connected account. Stripe Terminal creates direct MXN `card_present` PaymentIntents
with automatic capture. Reader hardware, sandbox and live activation are separate verification steps. The
integration has no route that fabricates payment confirmation.

## Staging setup

Use a separate Supabase project with synthetic data and a Stripe sandbox. Once the staging ACTV baseline
schema is in place, apply every pending migration for the deployed revision, including shared schema changes
used by Stripe and Mercado Pago. For the integrated Stripe pilot, deploy `actv-checkout`,
`actv-organizer-connect`, `actv-stripe-webhook` and `actv-stripe-reconcile`. Deploy `actv-admin-payments`
for the `/pagos` checks and `actv-stripe-terminal` for in-person payments. For a Stripe-only staging event, keep
`mercadopago_enabled=false`. Deploy `actv-mercadopago-webhook` for the separate Mercado Pago Payments API sandbox.

Set these values through Supabase Edge secret management. Put local-only values in an ignored env file.
Keep Stripe secrets, webhook signing secrets, and privileged Supabase keys on the server.

| Variable                       | Value                                                                                                                                                                                     |
| ------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ACTV_STRIPE_MODE`             | `test` for Stripe sandbox, `live` only on the approved production setup                                                                                                                   |
| `ACTV_STRIPE_SECRET_KEY`       | Platform Stripe API secret scoped to the configured mode, with Connect account/link, Checkout, PaymentIntent, refund read/write for the admin panel, dispute read, payout/balance read, and opted-in Terminal permissions |
| `ACTV_STRIPE_PUBLISHABLE_KEY`  | Platform Stripe publishable key for the same sandbox or live mode. Set it with the matching migration, Edge Functions and race page to activate new integrated purchases. |
| `ACTV_STRIPE_WEBHOOK_SECRET`   | Signing secret for this exact Connect event destination in the configured mode                                                                                                            |
| `ACTV_STRIPE_RECONCILE_SECRET` | Unique unpredictable worker secret of at least 32 characters                                                                                                                              |
| `ACTV_APP_URL`                 | `https://staging-pdv.actv.mx` for hosted staging. `http://localhost:3000` is supported for a local test |
| `ACTV_STAFF_ORIGIN`            | Optional separate HTTPS origin for the cashier site when it differs from `ACTV_APP_URL`                                                                                                   |

The Supabase runtime provides `SUPABASE_URL` and `SUPABASE_SECRET_KEYS` (default `secret` key) or the legacy
`SUPABASE_SERVICE_ROLE_KEY`. `supabase/config.toml` configures the Edge gateway. The organizer, admin and
terminal handlers verify the Supabase user token and the database checks scoped assignments. The public
checkout requires both order UUID and opaque status token for status/resume. The integrated race page retains
the random request ID and event ID in session storage before requesting a reservation. It can use those to
recover its private order after a lost response or reload. It never stores the PaymentIntent client secret.
Historical hosted sessions keep their original return links. Use the same Stripe sandbox for the platform key,
connected Mexican Standard account and webhook destination.

Use the Stripe Connect destination for **events on connected accounts**, snapshot format, for
`actv-stripe-webhook`. Subscribe to the set enumerated in `_shared/stripe-events.ts`. Stripe’s endpoint path
is `/functions/v1/actv-stripe-webhook`. Keep legacy JWT relay verification disabled for this specific
function. The function verifies the exact signed body and rejects a bad signature before any database access.
It stores minimal IDs and type, fetches the current provider object scoped to the signed account, and only
matches the bound online PaymentIntent, historical Checkout session or Terminal PaymentIntent. Install and verify the test
destination before exposing a published event.

Schedule a single invocation each minute of `POST /functions/v1/actv-stripe-reconcile`,
`Content-Type: application/json`, `x-actv-reconcile-secret: <secret>` with `{"limit":10}`. Store the header
value in a secrets manager or Supabase Vault for a reviewed scheduler integration. The worker is privileged
and is independent of the public status poll. Alert on failed HTTP responses, failed records or oldest
unprocessed event age. Rows keep provider event IDs and sanitized failure codes for replay triage. The worker
claims due provider events one at a time, up to the requested limit. A claim reserves the event for eight
minutes while its worker is active. If that worker stops before finishing, a later run can claim the event
after the lease expires. Acknowledgments from an expired lease cannot change the event. A successful direct
Stripe delivery can still complete it immediately. Provider failures keep an exponential retry delay of
15 seconds to one hour. The worker gives the oldest due order a turn before processing other queues. It checks
bound pending payments, closes expired integrated orders with no linked intent, and recovers eligible admin
refund records using read-only Stripe lookups. User-initiated status reads can also check the bound online
intent, throttled in Postgres. Only verified captured money can issue a folio.

### Verify Stripe authentication and platform credit

In the ACTV Stripe sandbox use the Mexican connected organizer, a staging race with a $350 MXN package and a
$15 MXN sandbox fee per folio, and a [Stripe test card that requires a challenge](https://docs.stripe.com/testing#3ds-cards).
Open the race page and complete the challenge. Verify that the session returns to the same race, ACTV issues
exactly one folio after capture, and repeating the status request leaves that folio unchanged. Repeat with a
second order whose challenge is abandoned. It must not issue a folio. The read-only evidence script checks
the completed ACTV PaymentIntent, the Charge's authenticated `challenge` outcome, the platform Application Fee,
and its own Stripe balance transaction. This is evidence of a balance credit in test mode, not a bank payout.

Run `node tests/stripe-sandbox-evidence.mjs` with a securely supplied `ACTV_STRIPE_SANDBOX_SECRET_KEY`,
`ACTV_STRIPE_SANDBOX_CONNECTED_ACCOUNT` and `ACTV_STRIPE_SANDBOX_PAYMENT_INTENT`. The fixture defaults to
35000 and 1500 centavos, with overrides `ACTV_STRIPE_EXPECTED_AMOUNT_MINOR` and `ACTV_STRIPE_EXPECTED_FEE_MINOR`.

### Mercado Pago Payments API sandbox

Create a Mexican Checkout API Marketplace application for Split 1:1. For organizer OAuth set
`ACTV_MP_OAUTH_CLIENT_ID`, `ACTV_MP_OAUTH_CLIENT_SECRET`, `ACTV_MP_OAUTH_REDIRECT_URL` and
`ACTV_MP_OAUTH_ENCRYPTION_KEY` as server-only secrets. The encryption key must be 32 random bytes encoded
as unpadded base64url, backed up securely and shared consistently by the Edge functions. Losing or changing
it makes stored connections unreadable. Configure the identical static HTTPS callback in Mercado Pago and
enable PKCE on the application. Deploy `actv-mercadopago-connect` and the callback/start web routes.
Use the application signing secret in `ACTV_MP_TEST_WEBHOOK_SECRET`.
Use the deployed HTTPS `/functions/v1/actv-mercadopago-webhook` URL in `ACTV_MP_TEST_WEBHOOK_URL` and select
payment webhooks for the test application. Deploy `actv-mercadopago-reconcile` with a separate
`ACTV_MP_RECONCILE_SECRET` of at least 32 characters. Configure `actv_mp_reconcile_url` and
`actv_mp_reconcile_secret` in sandbox Vault and apply `supabase/operations/schedule-mercadopago-reconciliation.sql`.
The organizer selects Mercado Pago, links a Mexican test seller, then opens online sales for the event.
Each seller's encrypted access and refresh tokens are bound to its organizer and test mode; an ambiguous
refresh requires a fresh authorization. A seller from another event cannot receive the payment.
Checkout API test credentials can use either a TEST or APP_USR prefix. ACTV requests test OAuth tokens,
rejects explicit live-mode responses, and verifies the returned collector is the matching Mexican test
user through /users/me before storing a token. The direct adapter processes sandbox validation failures
using the established sandbox context. [Mercado Pago credentials](https://www.mercadopago.com.mx/developers/es/docs/checkout-api-payments/additional-content/your-integrations/credentials)
and [OAuth token reference](https://www.mercadopago.com.mx/developers/en/reference/authentication/oauth/_oauth_token/post). The sandbox
adapter is explicitly unavailable in live mode. Hosted Supabase projects require organizer OAuth for
new integrated purchases. The older single-seller variables remain for local fixtures.
Match the OAuth callback to `ACTV_APP_URL` and the webhook destination to the enrolled `SUPABASE_URL`.

The runner stays on the race page using MercadoPago.js hosted card fields and, when required, the issuing bank's
3DS iframe. ACTV stores the order and an attempt before any provider POST, sends `application_fee` and the amount
from Postgres, and recovers ambiguous outcomes through `/v1/payments` and the attempt's external reference.
Only a verified rejection or cancellation enables another attempt on that order. A registered webhook queues
the payment identity for read-only reconciliation. The Mercado Pago schedule checks that queue independently of
Stripe. Application-level payment notifications that omit the attempt_id parameter may requeue an already-bound
payment through the service-only RPC added in migration 174. For an unresolved attempt, the scheduled worker
continues to search by its original external reference. In both cases it verifies the provider payment before changing
folios, admission or refunds. Test a correct payment, a lost response, a rejection, a challenge and a late webhook; verify actual
commission credit with the [Split 1:1 sales report](https://www.mercadopago.com.mx/developers/es/docs/split-payments/split-1-1/additional-content/reports/sales-report/report-fields).
Provision the scheduler explicitly in staging and production. This repository does not install credentials, a
hosted event destination, or a cron schedule by itself.

## Payment paths and verification

- `actv-admin-payments`: the payments manager can list and inspect local orders, see Stripe charge details, and issue a full refund against an eligible card payment. The request records the manager, reason, commission choice, and Stripe refund ID. Use Stripe for partial refunds and reconciliation exceptions.
- `actv-checkout`: `event` resolves a published UUID or slug, `start` opens one hosted Checkout session using
  the recorded order amount, `status` reads database state, and `resume` retrieves the same still-open session
  for that order token. Checkout and onboarding use Stripe's canonical HTTPS hosts during the pilot.
- `actv-organizer-connect`: authenticated `onboard` creates or reuses a Standard account and creates a fresh
  Stripe-hosted link. `status` checks Stripe-side charges/payouts configuration. Returning from onboarding
  does not enable an event automatically. Publication is a separate authenticated action in the organizer
  area.
- `actv-stripe-terminal`: authenticated `start`, `status`, `retry`, and `cancel`. The reader comes from the
  configured event and the connected account, never a browser-supplied reader ID. Test on a Stripe simulated
  reader in an eligible `MX` location, then separately on the actual approved device. With collection
  underway, cancel on the reader first and then repeat the app cancellation. When card payment is uncertain,
  check the same PaymentIntent before taking another tender.
- `actv-stripe-webhook` plus reconciler: use the same state-sync logic. Checkout requires a paid/complete
  session with an associated succeeded PaymentIntent and a captured Charge of the exact currency and amount.
  Terminal requires the corresponding succeeded `card_present` intent and captured Charge. Eligibility
  reflects known reversals. On automatic payouts, `payout.reconciliation_completed` triggers payout
  balance-line capture. Payout state, gross, fee, net and Stripe references support matching to a bank
  statement. Stripe payout `paid` alone does not match a bank deposit. Manual payouts require a separate
  statement workflow.

Stripe sandbox purchases and the local regression tests used the local ACTV backend. Hosted staging still
needs the checkout, Connect webhook and scheduled reconciliation verified together. For a MXN 350 online
purchase, compare the captured charge on the organizer account, one eligible folio in ACTV, and the matching
MXN 15 [Application Fee](https://docs.stripe.com/api/application_fees) on the platform sandbox. Resend the same
event and check that the counts stay at one. Test failed and abandoned payments, out-of-order success and
expiry, interrupted delivery followed by scheduled recovery, and refunds. Test Terminal and payout exports
separately if those features are in scope. The offline commands below exercise synthetic Stripe responses and
fixture signatures.

```sh
deno test --allow-env --config supabase/functions/deno.json supabase/functions/_shared/payments_test.ts
deno lint --config supabase/functions/deno.json supabase/functions
```

[Stripe Standard onboarding](https://docs.stripe.com/connect/standard-accounts) ·
[Direct charges](https://docs.stripe.com/connect/direct-charges?platform=web&ui=stripe-hosted) ·
[Connected account webhooks](https://docs.stripe.com/connect/webhooks) ·
[Server-driven Terminal](https://docs.stripe.com/terminal/payments/collect-card-payment?terminal-sdk-platform=server-driven)
· [Balance transactions and automatic payouts](https://docs.stripe.com/api/balance_transactions/list) ·
[Edge Functions and Stripe webhook signatures](https://supabase.com/docs/guides/functions/examples/stripe-webhooks)
