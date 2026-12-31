# ACTV staging and release delivery

`ACTV candidate verification` establishes clean exact-source CI. A successful
canonical main push triggers `ACTV release delivery`, which packages that
exact source. Automatic deployment to synthetic staging requires the repository
variable `ACTV_AUTO_STAGE=true`. Leave it unset during read-only audits and while
reconciling interrupted releases.
The controller runs reviewed default-branch code, checks the actual GitHub run
through the API, rejects PR/fork/failed triggers and skips superseded main runs.
Manual preparation/deployment uses the same normalized implementation path;
production always requires explicit main dispatch and W6/environment approval.
A source package is not a precompiled binary: Hostinger builds
the pinned payload with the selected target configuration and Node 24. The
release identity binds its source tree, migration/function/job inputs, public
configuration identity and source verification evidence. The source/payload
contract is portable; hosting is an adapter.

## Enrolled targets

The candidate's public bindings are `ops/staging-target.json` and
`ops/production-target.json`. The proposed canonical staging host is
`https://staging.actv.mx`, with public pages at the root and staff at `/pdv`.
The existing `https://staging-pdv.actv.mx` remains the old hosted site until
an authorized migration. Staging retains the separate free Supabase project
`ACTV-Staging` (`fwbvbppwixzbearrlsza`). It never uses the production backend
`ndjqyootqtnygyzhbjrz`, live provider mode or copied business records.
The proposed canonical production host is `https://actv.mx`, with staff at
`/pdv`. Production retains its existing backend. The former `pdv.actv.mx`
entry is retained in application routing for compatibility. Provisioning the
new host, preserving legacy-host redirects, registering Supabase Auth redirect
URLs and updating the provider OAuth callback require separate hosted
acceptance. The retained WordPress store must have a verified distinct origin
before production release. These source bindings do not provision DNS or hosting.

The current Supabase organization reports Free. The new staging project used
available free capacity and did not change billing or purchase an add-on.
Hostinger staging and WordPress share the existing hosting plan's compute.
Run only bounded functional smoke there: a distinct hostname and database do
not isolate CPU/process/memory load. The W6 burst workload needs separately
accepted compute capacity. Free staging can pause; availability is observed,
never inferred from a successful old run.

## One-time configuration

Use GitHub environments `actv-staging` and `actv-production`. Restrict staging
to the reviewed staging/integration branch and main; restrict production to
main and require the release owner's approval. The approval remains a
procedural control, not cryptographic independent-review proof. Keep the final
independent source review and the actual operator's acceptance evidence.

Staging environment secrets:

- `SUPABASE_ACCESS_TOKEN`: management access used only for the enrolled synthetic
  staging backend; never provided to a production database job.
- `ACTV_APP_ENV_JSON`: the complete real app configuration object, with
  `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`,
  `SUPABASE_SERVICE_ROLE_KEY`, `ACTV_PUBLIC_RACE_MODE`,
  `ACTV_LEGACY_WORDPRESS_ORIGIN`, `ACTV_STAFF_ORIGIN` and optional telemetry setting. The backend
  URL must match the enrolled project. The provider access key stays in Edge
  secrets, not in this app configuration.
- `HOSTINGER_API_TOKEN`: the hosting credential, available from the existing
  repository secret or a narrower environment secret.

Hostinger's environment-read API masks values. Never copy its `********`
values into a replacement request. Deployment sends the full desired real
configuration over stdin, then builds a fresh app because public values are
compiled into browser output. The reviewed target includes the public anon-key
hash, race mode, WordPress origin and staff origin, so changing those values
requires a new target binding and release identity. Server credentials are never
hashed into that identity. Public credentials must be an anon-role JWT for the
target or a publishable key; a service-role/secret key is refused in that slot.
Read-only Auth checks verify both keys against the selected backend before any
hosting mutation. Secret values, raw CLI logs and private files
never enter the source/published evidence artifacts.

The staging backend adapter checks the real project identity, refuses unknown
existing schema, verifies platform-owner default privileges already match the
captured baseline, then installs schema-only baseline and ordered migrations.
Its private `actv_release.migrations` ledger binds hashes and records each
forward migration in the same transaction. It refuses changed or reordered
applied history. The candidate's explicit function list is deployed with its
existing authorization contracts. Excluded provider functions are not added.

Public intake admission uses [Cloudflare Turnstile Siteverify](https://developers.cloudflare.com/turnstile/get-started/server-side-validation/) for new unpaid checkout reservations, quotation submissions and WhatsApp signup. Create a separate managed widget for each reviewed hostname, with appearance set to interaction-only; supply `NEXT_PUBLIC_ACTV_TURNSTILE_SITE_KEY` and `ACTV_TURNSTILE_SECRET_KEY` in the matching Hostinger configuration and the same server secret in the matching Supabase Edge secret store. Keep the site key public and secret private. Use real target-bound widgets for hosted acceptance; local synthetic verification never calls Cloudflare. The staging GitHub environment may temporarily set ACTV_STAGING_TURNSTILE_TEST_KEYS=true to use Cloudflare’s documented dummy pair on the exact synthetic project and hostname. This exercises the integration and provides no bot protection. Disable the variable and enroll the real pair through ACTV_STAGING_TURNSTILE_JSON before accepting abuse protection. Production rejects every dummy key. Verify missing, wrong-action, wrong-host, reused and successful proofs and original order recovery. The forward migration makes the quote submission RPC service-only, so keep intake paused during the backend/application transition until the new route is observed. Do not reopen intake if configuration is incomplete. Approval and privacy review of the external challenge are part of the existing G7/L1 acceptance.

This prepares the application contract with new sales paused. It does not enroll
Stripe or Mercado Pago sandbox credentials/webhooks, SMTP, reconciliation/cleanup schedules,
external alerts or physical devices. The backend receipt states those remaining
gates. No worker or new sales is silently activated by application delivery.

### Hosted payment recovery and worker health

#### Provider preflight

Use the exact candidate SHA, successful GitHub CI run ID and attempt, and
enrolled staging target. Preparation uses `deploy=false`. If the candidate's
branch is absent from the staging environment policy, record that as pending
until an authorized staging reviewer enrolls the exact branch. Confirm sales
remain paused before hosted application or backend changes.

| Provider | Required staging configuration | First acceptance |
| --- | --- | --- |
| Stripe | `ACTV_STRIPE_MODE=test`, same-sandbox `ACTV_STRIPE_SECRET_KEY` and `ACTV_STRIPE_PUBLISHABLE_KEY`, and the connected-account `ACTV_STRIPE_WEBHOOK_SECRET`. Use a charge-enabled Mexican connected test account. Enroll `ACTV_STRIPE_RECONCILE_SECRET` and the matching worker entries in sandbox Vault. | From a synthetic race, complete a 3DS challenge, verify the signed connected-account webhook, one folio per participant, receipt recovery, and the organizer charge and ACTV application fee. |
| Mercado Pago | `ACTV_MP_OAUTH_CLIENT_ID`, `ACTV_MP_OAUTH_CLIENT_SECRET`, `ACTV_MP_OAUTH_ENCRYPTION_KEY`, and `ACTV_MP_OAUTH_REDIRECT_URL=https://staging.actv.mx/api/mercadopago/callback`. Enable PKCE on the test application. Set `ACTV_MP_TEST_WEBHOOK_SECRET` and `ACTV_MP_TEST_WEBHOOK_URL` for the enrolled Supabase project's `/functions/v1/actv-mercadopago-webhook`. Enroll `ACTV_MP_RECONCILE_SECRET` and the matching worker entries in sandbox Vault. | Link the Mexican organizer test seller, place a test-card order on its race page, and verify challenge or decline handling, seller and fee, signed payment notice, worker reconciliation, one folio per participant, and receipt recovery. Use the Payments API flow. |

Create separate synthetic races and organizer identities for the two tests.
After confirming the deployed frontend, ledger and active function versions,
use the staging admin to open checkout only for the rehearsal window. Keep
other event checkout disabled. Restore the staging sales pause after testing.
Provision test email and each reconciliation schedule explicitly. Keep
production credentials and real customer data out of the rehearsal.

Independently of checkout, the payment-health sampler can run in sandbox mode
with notifications off. After the corresponding jobs are scheduled, enable their
monitoring in `supabase/operations/schedule-payment-health.sql`. The sampler
reports overdue provider orders, the oldest unresolved refund, and completion
times for reconciliation and kit-evidence cleanup. A reconciliation worker with
no successful progress for five minutes, or daily cleanup with no successful
progress for 26 hours, raises a stale-worker signal. A completed run with
reported failures raises a separate signal. Use independent monitoring for the
sampler itself.

For the rehearsal, start a hosted sandbox checkout with a synthetic event,
complete the payment with a sandbox card and delay its connected-account webhook.
Leave the order-status page closed until scheduled reconciliation has had a
chance to run. Confirm the existing order gets one eligible folio per paid
registration, then redeliver the original Stripe event and confirm the order
and folios are unchanged. Interrupt reconciliation under the sandbox monitor
and restore it. Verify incident and recovery delivery at the nominated receiver
as well as in the health records. Record the hosted release SHA and the observed
outcomes without including personal data or credentials.

## Automatic staging and manual preparation

After a reviewed main merge passes candidate verification, follow the automatic
release preparation. If automatic staging is enabled, follow that deployment.
Check the running version before considering a second deployment.
The controller verifies event type, canonical repository, workflow path, exact
SHA/run and current main identity before staging can obtain environment secrets.
Concurrency serializes the stage; a late successful old-main run is skipped.

For a deliberate manual preparation or rehearsal, dispatch
`.github/workflows/release.yml` on the reviewed branch, with:

1. `source_sha`: full 40-character commit with successful candidate verification.
2. `ci_run_id`: the numeric ID from the candidate verification summary or
   Actions URL. Record the exact commit and attempt with it. Reruns retain the
   same run ID and get a new attempt-specific artifact.
3. `target=staging`.
4. `deploy=false` to prepare only, or `deploy=true` for the enrolled stage.

The workflow reads the successful run through GitHub, downloads its exact
source-evidence artifact for the current attempt, validates every required verification step and builds
a source payload from Git objects. Its release manifest pins the Git tree;
the hosting adapter reconstructs that tree and verifies every uploaded source
file plus the two declared identity overlays. Missing/extra/changed files,
symlinks and a dirty source checkout are refused.

The backend is updated forward only on the enrolled synthetic project. Hosting
then saves an intent before configuration/build mutation, uploads the prepared
payload, observes the exact returned build ID and checks `/api/version` plus
bounded read-only page routes. The receipt explicitly distinguishes that smoke
from transaction/provider/device/load acceptance. The hosted build ID and
previous compatible build reference are retained.

For a lost mutation acknowledgment, inspect the saved intent and actual host
build history. Never automatically resubmit a deployment or assume the last
upload failed. A repeated backend invocation reads its atomic ledger before
applying a pending migration. An unknown bootstrap state requires reconciliation;
it never resets an existing database to make the check pass.

## Production promotion

Production deployment dispatch is available only from main, for source in
main's history. The production environment must hold target-bound records:

- `ACTV_STAGING_RECEIPT_JSON`: the observed exact-source staging receipt.
- `ACTV_BACKEND_RECEIPT_JSON`: the separately accepted production backend
  deployment/maintenance receipt with the same source/tree, project and full
  contract hash; its `status` is `contract_deployed`, `salesPaused=true` and its
  observation evidence is hashed. The app workflow cannot manufacture this by
  applying production SQL.
- `ACTV_W6_APPROVAL_JSON`: `actv-w6-approval-v1`, exact `sourceSha`,
  `productionTargetSha256`, `stagingReceiptSha256`, `w6Status=accepted`,
  `newSalesPaused=true`, `backupReceiptSha256`, `recoveryReceiptSha256`, distinct
  named `engineeringReviewer` and `operationsReviewer`, and `scenarios` entries
  with `id`, `status=PASS`, `evidenceSha256`. These references identify the
  retained genuine evidence; recording hashes cannot make unperformed tests pass.
- `ACTV_APP_ENV_JSON` and the hosting credential for the actual production app.

Before any production mutation, approval validation checks the exact staging
release manifest, production bindings, complete applicable W6 scenario coverage,
closed decisions/evidence, assigned owners, inventory, backup and recovery. Applicable W6 scenarios must also be recorded as PASS in the readiness record, and every referenced owner role must be assigned.
It also requires the retained WordPress HTTPS origin to be distinct from the
new ACTV public and operations hosts (including the public alias and staging).
The present production-target WordPress binding remains a cutover blocker until
the retained destination is supplied and verified; staging can retain its
existing outbound navigation target.
The current readiness record remains unqualified, so it cannot pass this gate.
W7's explicitly post-switch outcomes are not fabricated as predeployment passes.

Production database/functions/jobs maintenance, coordinated old-writer shutdown,
actual equipment/provider acceptance, sales reopening and first-shift acceptance
remain the existing W6/W7 procedure. The app workflow does not migrate production
or open sales. Hostinger dry-run checks the verified package, target, file count and build settings before staging backend changes, and again before deployment submission. An instant app rollback still requires a compatible observed database/functions state. Deployment metadata does not establish transactional health.

## Recovery

Keep the hosting intent, exact source package, observed release/build ID and
backend state together. After cancellation, use the backend journal as a lead,
then reconcile the actual migration ledger, active function versions and web
identity. A journal entry marked started may have reached Supabase without a
recorded acknowledgment. A forced stop can prevent the journal upload. Require
an observed full backend receipt and matching web identity for staging
acceptance. A failed build does not authorize a second allocator or
an old database restore. Before new obligations, use the rehearsed compatible
app recovery. After any new order/attempt, pause new creation, retain callbacks,
lookup and reconciliation, and use compatible app rollback or forward repair.
Restore of an old database would discard new cash/provider obligations and is
not an application rollback.

Hostinger supports an instant application rollback to retained successful
builds; the responsible operator verifies schema/configuration compatibility
and running `/api/version` afterward. Do not automatically trigger an app
rollback without proving that compatibility. Recovery time, retained cash and
provider records, backup restore and responder escalation still need W6 proof.

Verification: `node --test tests/release-delivery.test.mjs`, `npm run test:unit`,
lint, TypeScript, production build and mandatory exact-source CI. Official API
references used: [Hostinger CLI](https://github.com/hostinger/api-cli/tree/v5.0.0),
[Node versions](https://www.hostinger.com/support/how-to-select-the-node-js-version-for-your-application/),
[Supabase Management API](https://supabase.com/docs/reference/api/introduction),
[Supabase billing](https://supabase.com/docs/guides/platform/billing-on-supabase).

See [integration rules](integration-rules.md) for branch composition,
provider contracts and evidence handoff.

The read-only `ACTV read-only health monitor` workflow uses the existing health probe. Its manual target and expected SHA must match the running release. Configure the dedicated repository secret `ACTV_STAGING_HEALTH_TOKEN` or `ACTV_PRODUCTION_HEALTH_TOKEN` for its target; leave scheduled monitoring disabled until the responsible owner accepts notification delivery. Set `ACTV_MONITOR_TARGET`, `ACTV_MONITOR_EXPECTED_SHA` and `ACTV_MONITOR_ENABLED=true` to enable the 15-minute independent probe after review. It uses no deployment or provider credentials. Demonstrate an unhealthy or stale fixture reaches the named responder and records recovery; successful local checks are not hosted alert acceptance.

### Dedicated staging health credential

The staging release can overlay the independently generated repository secret
ACTV_STAGING_HEALTH_TOKEN on the staging application configuration as
ACTV_OPS_HEALTH_TOKEN. Both preflight and deployment use the same overlay,
which is removed from the environment passed to the Hostinger client. The
production target does not consume this overlay. Once the exact staging
release is observed, manually dispatch the existing health monitor with
target=staging and the full observed SHA. A failing run is meaningful even
when public routes work: inspect only the aggregated signals and reconcile
the original transactions before marking service healthy. Record delivery and
acknowledgment by the named primary and backup during the F4 drill.

During the paused staging rollout, refresh any open cash custody manager tabs
after deployment. The former unchecked cash resolution endpoint rejects direct
client access. The updated desk requires the current custody revision before
recording a physical return or retained amount. Resume the controlled staging
rehearsal after verifying the current application revision.
