<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->

## ACTV repository

Start ACTV product, architecture, build and review work with the [work order and approved business rules](docs/actv-business-rules.md). Report mismatches between approved behavior and the current implementation. The 2026-12-31 decisions supersede older guest-purchase, mandatory-photo and connected-only assumptions in the November scope and implementation plan. Preserve recovery for existing orders.

Follow the Master Plan stages. Business logic → architecture → database → security → payments → performance (6A) → in-depth testing (6B) → DevOps. Business logic, architecture and D01 to D22 are approved. Performance applies to every stage. Preserve compatible query and connection improvements. Investigate repeatable regressions above 5% with controls enabled. Use the approved p95 and freshness targets in D01 to D03. Master Plan 8.2. Apply the five approved Red Team rules RT01–RT05 in the shared business rules. Map affected work to A01–A16. These are future acceptance cases, not test results or authority to execute. Apply the shared P01–P10 payment decisions and preserve their open limits. Never promise instant bank delivery or infer permission to advance funds. Security decisions S01 to S30 are approved as design. Payments are under review. Only the ACTV owner has full access, technical control, GitHub and release administration, power to create superadmins and authority to publish tariffs. Rudy and Pedro retain their approved operational and financial scope. Keep two-person approvals where required. Agents never inherit owner powers. Plan owner SMS and email for incident, failure and recovery monitoring without sending or configuring anything unless expressly authorized. Testing is pending. Respect the current task and distinguish approved behavior, proposed design, implementation and measured evidence.

Preserve the staging frontend and navigation. Reuse the existing React and TypeScript components with their HTML and CSS. Staff hardware is Android with PT210 printers. The first field option is Capacitor with native SQLite, pending hardware qualification. Keep one modular backend and shared PostgreSQL with tenant isolation. For new chargeable web purchases apply MXN 15 per registered participant plus applicable VAT, including packages and relays sharing a single number. This supersedes older per-base wording. Preserve past terms and all counter exemptions.

New online race orders require a buyer account. Physical registration works without a runner account or network. A station owns an exclusive lot until reconciliation. SQLite on each tablet and central PostgreSQL are approved boundaries. Separate a repeated operation, a second capture and a second independent sale for the same person. Only the platform owner has technical authority.

The current candidate is a Next.js application with a Supabase backend. Use replaceable provider adapters. Keep unapproved schema and infrastructure alternatives as proposals. Read only the additional documentation needed for the task.

- Locate the workflow in [docs/repository-map.md](docs/repository-map.md). Keep routes in app, feature logic in features and shared code in shared.
- [docs/local-development.md](docs/local-development.md) covers the synthetic development environment. For payment, access or deployment work consult [docs/integration-rules.md](docs/integration-rules.md) and the relevant workflow/readiness or release record.
- Keep Stripe and Mercado Pago independent. Preserve the original order, authoritative payment, capacity, one paid folio per registration and kit custody. Use the current SQL/RPC contract; add only forward migrations.
- Use npm run check for quick feedback, npm run test:feature -- registration (or another listed feature) for focused unit tests, and npm run verify for release-candidate verification. Use npm run schema -- <name> to locate current database contracts.
- Use synthetic data; keep credentials outside source and logs. Preserve local work and the integrated candidate. A production or staging deployment needs explicit target authorization; release preparation is read-only.
- Record operational acceptance in docs/implementation-readiness.json. A passing test or prior deployment does not accept a new release.

## ACTV design identity

- For any UI work, start with [the staged identity and comparison procedure](docs/visual-identity.md). Record the reference route and running revision before choosing styles.
