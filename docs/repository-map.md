# ACTV repository map

| Workflow | Routes or entry points | Implementation and verification |
| --- | --- | --- |
| Race discovery | `/inicio`, `/carreras` | [Discovery](../features/race-discovery/) · [public race API](../supabase/functions/actv-checkout/) |
| Registration and folio recovery | `/carreras/[slug]`, `/registro/estado` and the event roster | [Registration](../features/registration/) · [checkout function](../supabase/functions/actv-checkout/) · [contracts](../tests/registration/) · [guide](workflows/registration-operations.md) |
| Payments, refunds, and reconciliation | `/pagos`, event reports and Stripe/Mercado Pago callbacks | [Payments](../features/payments/) · [Edge functions](../supabase/functions/) · [jobs](../supabase/operations/) · [contracts](../tests/payments/) |
| Counter sales and receipts | Sales in `/operaciones` | [Point of sale](../features/point-of-sale/) · [Stripe Terminal](../supabase/functions/actv-stripe-terminal/) · [contracts](../tests/point-of-sale/) · [recovery guide](workflows/evidence-receipts-recovery.md) |
| Kit handover | Kits in `/operaciones` | [Kit handover](../features/kit-handover/) · [evidence function](../supabase/functions/actv-kit-evidence/) · [cleanup function](../supabase/functions/actv-evidence-cleanup/) · [contracts](../tests/kit-handover/) |
| Event operations | `/operaciones` roster, settings, reports, athletes, and clubs | [Event operations](../features/event-operations/) · [contracts and browser tests](../tests/event-operations/) · [guide](workflows/registration-operations.md) |
| Staff access | Users in `/operaciones` | [Staff access](../features/staff-access/) · [contracts](../tests/staff-access/) · [baseline and staff lifecycle](verification/staging-baseline.md) |
| Quotations | Quotations in `/operaciones` | [Quotations](../features/quotations/) · [shared staging baseline](verification/staging-baseline.md) |
| Organizer portal and payment enrollment | `/organizadores` | [Organizer portal](../features/organizer-portal/) · [organizer connection](../supabase/functions/actv-organizer-connect/) · [portal contracts](../tests/portals/) |
| Runner account, private attendance, and shared achievements | `/mi-actv`, `/logros/[slug]` | [Runner account](../features/runner-account/) · [runner tests](../tests/runner-account/) · [portal contracts](../tests/portals/) |
| Existing store and account redirects | `/tienda`, `/producto`, `/carrito`, `/finalizar-compra`, `/ajustes` | [WordPress integration](../features/legacy-store/) · [redirect tests](../tests/legacy-store/) · [historical inventory](archive/wordpress-preservation.md) |

Keep route metadata, route configuration, and HTTP entry points in [`app/`](../app/). Put the underlying screens, contracts, and services in the workflow's directory in [`features/`](../features/) and put its verification in [`tests/`](../tests/). Use [`shared/`](../shared/) for the Supabase clients, authentication, and UI reused across workflows. The `legacy/` subdirectories hold historical event and organizer screens that current routes do not load.

Supabase discovers [functions](../supabase/functions/) by directory name. Shared Edge code is grouped under [`_shared/`](../supabase/functions/_shared/) by registration, kit handover, and payment provider. Supabase applies [migrations](../supabase/migrations/) in timestamp order. Add new migrations in sequence and treat applied files as immutable. Keep baseline fixtures at [`tests/staging/`](../tests/staging/), where verification and release delivery both consume them. The release payload also overlays `lib/release-identity.generated.json`, which supplies `/api/version`.

## Delivery and release records

- The [source candidate](../ops/source-candidate.json) describes the supported composition. Candidate versions identify source under evaluation.
- Candidate CI on the exact Git SHA produces verification evidence. [Release delivery](release-delivery.md) can package that source and records installation separately for each target. Release scripts live in [`scripts/releases/`](../scripts/releases/) with tests in [`tests/delivery/`](../tests/delivery/).
- Operational acceptance and opening sales are recorded in the [readiness record](implementation-readiness.json). A tag or GitHub release records publication. Use deployment and acceptance evidence to establish what is running and ready for use.
- [Archived project notes](archive/README.md) record earlier candidate composition and integration experiments.
