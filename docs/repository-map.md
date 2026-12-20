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
