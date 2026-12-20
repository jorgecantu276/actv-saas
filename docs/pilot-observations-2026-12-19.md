# ACTV pilot observations, December 18–19, 2026

## Exact observed release

- Source [7500a745a919124ece7b370d9f259683fb64d0bc](https://github.com/jorgecantu276/actv-saas/commit/7500a745a919124ece7b370d9f259683fb64d0bc), [candidate CI 50420358520](https://github.com/jorgecantu276/actv-saas/actions/runs/50420358520), ACTV-Staging only.
- Hosted identity confirmed at [version endpoint](https://staging-pdv.actv.mx/api/version). Project fwbvbppwixzbearrlsza, build 01a28bd2-9b66-7b26-a7ae-8d84048d4bb8, 82 migration ledger rows, no live orders/events, sales paused after every controlled purchase window.
- Backend applications in [50421045826](https://github.com/jorgecantu276/actv-saas/actions/runs/50421045826) and [50421784380](https://github.com/jorgecantu276/actv-saas/actions/runs/50421784380) completed or were reconciled; Hostinger lost upload acknowledgement. Both attempts were reconciled against host inventory before the verified artifact was uploaded manually to staging. Production jobs skipped.

## E25 — hosted sandbox financial and workflow evidence

| Scenario | Observed result |
| --- | --- |
| Stripe frictionless relay, first window | Order dcafbd4f-9bc0-4fed-995c-d3803accfba4, MXN300 gross, one capture, three A/B/C folios and original receipt. Fixture fee zero. |
| Stripe relay with configured fee | Order 79f1d0c6-9459-4538-9452-78611092703d, one captured MXN300 payment, actual commission MXN45, three relay folios and original receipt recovered. First click sent no confirm POST; same original intent recovered before confirmation. Full MXN300 refund succeeded, zero eligible folios and order voided. |
| Mercado Pago relay with configured fee | Order ee3d257c-5e7c-4057-8381-ea8913bd3358, one capture for MXN300, observed MXN45 commission, three A/B/C folios, original receipt after refresh. Scoped three-participant refund of MXN300 succeeded, zero eligible folios, order voided. |
| Stripe strong authentication | Separate attempts 8b9e2e8a-90ff-427a-bf12-d39f8a923c9d and f457b2ea-fe6e-424d-8d07-d757dc75a588 ended closed without capture or folios. Successful completed challenge is still required. |
| MP unresolved original | Order 5bc2ee9f-d246-47e3-951c-9f3109f6b2a9, one attempt in processing, missing provider match, no capture or folios. Retained for reconciliation using original identity. |
| Staff | First exact release 25de945, 65 hosted assertions, synthetic MXN100 cash order, one folio/capture, zero shift variance, same receipt, recovered JPEG synthetic kit evidence and duplicate rejected. No physical handover/print qualification. |
| Organizer and runner | Own-event scoped operation and other-event denial at 375/1440. For 7500a74, 49 hosted runner assertions including recover original order, same relay folios/receipt and unrelated runner denied. |
| Quote intake and public calendar | Seven public routes, quote request submitted and verified in manager inbox, cashier denied, archived by manager. Both provider fixtures present with their own buy link in calendar during controlled sale window at 375/1440. |
| End of test | 16 previous synthetic event flags restored, new test races disabled, sales paused, no unrelated recent orders and no live orders. |

Full prior CI includes actual local Auth/Mailpit and Storage services with synthetic fixtures and native PostgreSQL restore with equal logical hashes. Hosted SMTP, device, terminal and external alert evidence remain separate.

## E26 — independent read-only audit

Source and actual staging identity were verified again. 54 unit tests, TypeScript and lint (0 errors, 15 warnings) passed. Independent stage navigation covered 30 route/views at 375 and 1440 CSS pixels (15 each, HTTP 200), no page errors or document overflow observed. The date-specific disabled test race generated checkout 404 responses as expected. Eleven separate HTTP editorial/redirect checks confirmed archive pages, three representative galleries, RoadRunners deep link to Mi Tiempo Chip, Expo results index and redirects to the retained store origin, without following external redirects. Six role contexts were checked with existing synthetic accounts. Managers access both scoped races, cashier only its assigned race, organizers only their own race and narrow participant projection, runner and anon cannot access rosters, unrelated directory or quotes.

Direct metadata observations found all 64 app tables protected by RLS (53 private and 11 public), 187 public security-definer functions with 10 exposed to anon for intended public functions, and fixed search paths on security-definer functions in both app schemas. 85 sandbox orders total, 17 expired pending MP orders and six orders requiring review (three Stripe, three MP). No live orders/events. The 2027 community listing contained 63 published rows, five tentative, zero uploaded event flyers. Historical 2026 snapshot retained 15 posters. No production query, new purchase, refund, registration write or application deploy was made for this independent audit.

Detailed dossier and synthetic screenshots exist in the review workspace. This record deliberately preserves aggregate outcomes, exact source and order identifiers from the synthetic exercise, omitting private guest tokens, passwords, real contacts or photo payloads. Each affected readiness scenario now references the partial evidence and the conditions still to prove. No scenario has been marked PASS merely because a subset ran.

## Integration disposition from the independent review

The candidate was 102 commits ahead of origin/main at 7500a74. Open pull requests 8 (identity/refunds/history), 9 (worker health), and 10 (payment integration) have head commits ancestral to this candidate, preserving integration history. PR 11 (repository organization) and PR 14 (staging integration) are divergent drafts/reorganizations with broad path changes and require domain-level comparison before any merge, including the feature-directory rearrangement. PR 12 modifies package and lockfile on an older dependency branch. PR 13 modifies six verification/release files; the current candidate contains its own staging preflight, distinct target validation and test coverage. Exact head equality and ancestry alone cannot establish that divergent work is fully superseded. Preserve open PRs and review outlying behavior before accepting any replacement; no PR was merged or closed during this review.

## Current guard and evidence handling

Production cutover requires a distinct retained WordPress HTTPS host. The currently declared production target still uses actv.mx, which is the intended public ACTV landing origin. An acceptance check rejects that conflict, including the public alias, PDV and staging hosts. Staging retains the existing safe outbound WordPress destination. Actual DNS, ownership and availability of the future retained origin are still customer/infrastructure evidence.

The application adds document embedding protections, MIME sniffing restrictions and destination-specific referrer policy, while avoiding restrictions on the provider-hosted child frames or bank form submissions. Full payment-provider challenge acceptance remains open. See [MDN frame-ancestors](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Content-Security-Policy/frame-ancestors) and [MDN Referrer-Policy](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Referrer-Policy).

## Follow-up implementation and isolated verification

The next candidate addresses quotation integrity, the missing/challenged race route, actionable payment backlog, retained-store cutover guard, response headers, staff flyer inventory, and selective calendar hydration. Manager-only Incidencias lists up to twenty distinct original orders, preserving multiple reasons and allowing exact inspection. External monitoring receives numeric aggregates only. New quote arithmetic uses server-validated lines, custom prices, discount units and cent rounding; historical records remain readable unchanged. No legal rate or fee assumption beyond the existing quote calculation was introduced.

Integrated native PostgreSQL rehearsals `e2aabc89-979d-445d-a015-07d38463d5c8` and `b48ec226-3385-4512-aa8b-4335f578f143` passed fresh and retained schema, new quote and backlog contracts, finance, Edge, original ledger and receipt restore, role boundaries and the legacy-containment rehearsal. Final source checks before commit passed 67 unit tests, 57 Edge unit tests, TypeScript and ESLint (0 errors, 15 existing warnings). The complete hosted/browser/provider acceptance remains independent of these isolated results.

### Exact CI correction and dependency qualification

CI run [50429131735](https://github.com/jorgecantu276/actv-saas/actions/runs/50429131735) evaluated commit 952d8c6. Build, source unit tests, Edge unit tests, financial SQL (1,500 registrations and unique folios per provider, zero unfunded), Edge/PostgreSQL and portal SQL passed. Full staging stopped during the browser contract because the expected response keys predated the new aggregate backlog. The regression now checks the eight allowed count/age fields and compares them with actual local sandbox SQL. A fresh exact-source run is required.

Registry and lockfile audit identified the three css-what advisories fixed in 8.1.0. Cheerio 1.2.0 still declares older selector dependency ranges. An independently isolated Node 24 rehearsal using the explicit 8.1.0 override compared 34 fixed selectors and retained editorial, gallery, archive and calendar outputs against the previous lock. Output matched. Next 16.5.1 webpack standalone build and a compiled HTTP parser route passed in the isolated source harness. The lock-only change alters one resolved package and reports zero known npm production vulnerabilities. Three focused editorial-selector regressions preserve the application's existing parsing behavior; exact integrated CI installs the patched lock and verifies the complete app. [Advisory scope](https://github.com/advisories/GHSA-4x64-245j-54h4) · [Parser stack](https://github.com/advisories/GHSA-2xp8-p559-r942) · [Serialization stack](https://github.com/advisories/GHSA-9j36-46c5-8qff).

CI [50429976077](https://github.com/jorgecantu276/actv-saas/actions/runs/50429976077) verified the patched dependency installation/build, unit/Edge and financial/portal SQL. The browser test reached the calendar flyer checklist after checkout reconnect and manager correction succeeded. The per-selection request waiter timed out. It now observes actual server query parameters across the checklist, requires both unique server filters and each exact visible state, including uploading a real synthetic Storage image and the row changing lists. Repeated identical requests no longer gate the UI assertion. This is a test-harness correction; fresh exact-source CI remains required.

CI [50430832601](https://github.com/jorgecantu276/actv-saas/actions/runs/50430832601) passed the earlier contracts and revealed the specific nested select locator issue on the first flyer filter action. A local Chromium reproduction recorded zero matches for exact getByLabel on a wrapping label with selected options, and one match for the accessible combobox role/name. The integrated regression now selects by accessible role. All visible and network assertions remain intact.
