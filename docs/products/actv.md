# ACTV product and delivery report

Updated December 19, 2026. Supported source candidate **0.2.0-rc.5**, on `codex/actv-december-redesign-22`, includes public ACTV, Mi ACTV, the organizer portal, operations and payments. The exact previous hosted candidate 7500a74 was exercised in ACTV-Staging with sandbox-only transactions. [Hosted observations and independent review evidence](../pilot-observations-2026-12-19.md), [manifest](../../ops/source-candidate.json), [product board](https://github.com/users/jorgecantu276/projects/2).

| Product | Outcome | Source progress | Next release gate |
|---|---|---|---|
| ACTV | Complete public registration, folios, private runner history and event-scoped staff operation over one operational core | Newer supported app/backend work consolidated, excluded experiments preserved separately, repeatable source CI added | Hosted adoption/configuration, applicable decisions, device/recovery acceptance and W6/W7 |

## Development and CI

One candidate includes public/guest Stripe and Mercado Pago sandbox registration, Mi ACTV attendance, organizer workspace, retained staff modules, admin payments, refund recovery, webhook retries and supported shared SQL. Ordinary group purchases and event-scoped relay teams use the shared payment and folio contract. Existing-store redirects remain. New storefront and external timing are excluded. Mercado Pago live-mode activation remains excluded.

Independent review identified a lost-provider-binding recovery defect: paid Checkout sessions could no longer recover after the first ~15 minutes of a 45-minute hold. The source fix separates new-session validity from canonical recovery, uses the database order origin to stop before Stripe idempotency keys may expire, and tests late/expired, mismatched-object and old-window cases for online and Terminal. It does not replay provider creation beyond 23 hours; unresolved older cases remain operational review.

`npm run verify` runs lint, types, build, unit tests, payment migrations/financial fixtures, real Edge handlers with synthetic Stripe HTTP, portal permission/ownership contracts, and the full operational staging rehearsal. CI checks the exact PR head and retains .verification/evidence-index.json. The tool records source identity, dirty state, build identity, migration/function hashes, configuration mode and automated results. It makes no production qualification claim.

## Remaining acceptance

The single readiness record retains 15 open items and 29 formally unaccepted release scenarios. It explicitly references measured partial evidence for 26 scenarios and their remaining conditions under the observed hosted candidate. The captured nine-table operational baseline has clean and retained-record rehearsals on actual local Auth/Storage/PostgREST with schema/grant comparison and inactive job definitions. The profile-only provisioning gap is closed in source through atomic manager-authorized roles, assignments, recovery and revocation. Hosted adoption/settings and the rest of W2 acceptance remain open. Real tablet/PT210/reader, hosted 3DS and email, operational alert reception, legal decisions and W6/W7 remain pending.

Published source, green candidate CI, actual deployment and accepted production operation are distinct. No production deployment is performed by the candidate workflow. The most recent observed staging application/backend/configuration identity and its evidence are recorded independently from a qualified release.

## History

Scope and W0–W7 originate in the November 22 ACTV planning review. The November 26 organization baseline established one product, board and metrics; this candidate adds the source consolidation and reproducible checks. The original dirty checkout, excluded experiments and main/deployment history remain intact. Older targets/evidence retain their historical scope. Product progress is not represented as a completion percentage.

The [full baseline and staff lifecycle](../staging-baseline.md) documents the new stage, retained identity/evidence checks and explicit remaining release boundaries.
