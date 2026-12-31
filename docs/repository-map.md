# ACTV repository map

| Workflow | Route or entry | Implementation |
|---|---|---|
| Public races, calendar and editorial archive | /inicio, /carreras, /cronicas | features/race-discovery |
| Registration, checkout and order status | /carreras/[slug], /registro/estado | features/registration |
| Runner account and achievements | /mi-actv, /logros | features/runner-account |
| Organizer event and provider enrollment | /organizadores | features/organizer-portal |
| Race operations, roster, athletes, clubs, reporting | /pdv/carreras, /pdv/folios, /pdv/reportes | features/event-operations |
| Cash, cards, shifts and receipts | /pdv/caja | features/point-of-sale |
| Payments and refunds | /pdv/finanzas | features/payments |
| Kit pickup and private evidence | /pdv/kits | features/kit-handover |
| Staff access and privacy administration | /pdv/ajustes | features/staff-access |
| Quotation and lead follow-up | /pdv/ajustes, /nosotros | features/quotations |
| Existing WordPress store | /tienda, /producto, /carrito, /finalizar-compra | features/legacy-store |

Keep Next.js pages, metadata and HTTP handlers in app. Shared UI, auth, Supabase clients and HTTP parsing live in shared. The small lib directory holds genuinely cross-feature utilities and the deployed release identity.

Supabase functions keep their deployable directory names. Their shared provider-specific, registration and kit code lives under supabase/functions/_shared. Migrations are one immutable chronological ledger. The full synthetic rehearsal exports .verification/effective-schema.json (tables, current routine definitions, constraints and policies), so maintainers can inspect the effective schema without rereading every superseded function. Test code follows feature directories under tests; shared platform fixtures and baseline files remain in tests/staging. Run npm run test:unit for the single discovered local/CI unit suite or npm run verify for all synthetic phases.

## Integrated source

- Candidate d004135 contains the latest redesigned staging source and evidence, including PRs #8, #9 and #10 in its ancestry.
- PR #11 (repository layout) and #14 (staging integration) are reconciled by carrying forward the feature boundaries on top of that latest source, retaining its newer UI, fixes and migration history. Newer staff/calendar/marketing screens and tests join their domain.
- PR #12's framework update is already present (Next 16.5.1); this candidate also applies the compatible development-tool advisory fixes.
- PR #13's preflight and #14's reconnect regression are already present in the latest implementation and retained by the relocation. Earlier historical evidence links retain their original commit and path.
- Existing main and other branch histories are preserved for review. The consolidated branch records the reconciled earlier work as merge parents; superseded source is not restored. Production remains unqualified; see the [readiness record](implementation-readiness.json) and [release procedure](release-delivery.md).

Open the source candidate's draft change for review before changing protected main. Reconcile any further overlapping work into that candidate rather than starting another release line.

## ACTV worktree consolidation · 2026-12-31

Continue on `codex/actv-audit-remediation` through [PR 28](https://github.com/jorgecantu276/actv-saas/pull/28). The first-parent line carries the integrated application. [Plan 8.2 decisions](actv-business-rules.md) govern the work. The [readiness record](implementation-readiness.json) tracks acceptance.

The working tree based on `64da39c` contributed 71 paths, including seven forward migrations through `20261230180600`. The merge parents retain the seven other working trees. Inspect a historical change with `git diff <snapshot>^ <snapshot>`. The parser and payment recovery revisions `40db4d7` and `07718fb` are also retained with their patch-equivalent changes already present.

| Work | Historical snapshot | Integration decision |
| --- | --- | --- |
| Deno lockfile | [`3fb58761e2`](https://github.com/jorgecantu276/actv-saas/commit/3fb58761e24752cc2ad64bf0bf006fc32aaa28a5) | The workspace lock resolved Deno 2.9.6. The candidate pins 2.9.9 in package.json and its npm lock. |
| Public navigation and access | [`bf3144a8ab`](https://github.com/jorgecantu276/actv-saas/commit/bf3144a8ab6fd37e37f9b72f4ed6c291c5ea384a) | Use the current mobile navigation in shared/ui and account entry in shared/auth. The earlier layout and palette predate the approved staging identity. |
| Early checkout, timing and shop | [`a394681eed`](https://github.com/jorgecantu276/actv-saas/commit/a394681eedf8a250944fc964473357c43a554723) | Preserve the external timing source and WordPress store under the approved business rules. The prototype store, timing importer and their migrations stay historical. Refunds and payment processing now live in separate provider modules. |
| Recoverable cards | [`faa5caa613`](https://github.com/jorgecantu276/actv-saas/commit/faa5caa6137d46d3a2eba5dff9ef5e5fb32bdd41) | Keep Stripe Elements retry checks and Mercado Pago challenge and dispute handling in the current provider adapters. The snapshot retains both original card commits. |
| Stripe sandbox trace | [`fcaad722c9`](https://github.com/jorgecantu276/actv-saas/commit/fcaad722c9552282c6acff0f0c7ce8176b9d4437) | Keep the current payout import verification and detail_verified_at. The experimental migration 20261226021700 replaces actv_reconciliation and predates 20261228021800. Its separate platform fee, reversal and bank matching work is preserved for stage 5 review. Port compatible behavior with a forward migration before enabling it. |
| Discovery and services | [`819d5b9a57`](https://github.com/jorgecantu276/actv-saas/commit/819d5b9a57349686c6f8b70dc9113441739af51c) | Retain the mobile services disclosure, product list and public browser assertions in the current paths. |
| Race and payment recovery | [`be813fa8de`](https://github.com/jorgecantu276/actv-saas/commit/be813fa8de0805c4eeff467c95625e45a4b597cb) | All 97 paths match the current candidate or an earlier revision in its history after line ending normalization. Keep the later payment and custody changes. |
