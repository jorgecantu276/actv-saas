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

ACTV is one Next.js race, runner, organizer and POS application with a Supabase backend. Read only the documentation needed for the task.

- Locate the workflow in [docs/repository-map.md](docs/repository-map.md). Keep routes in app, feature logic in features and shared code in shared.
- [docs/local-development.md](docs/local-development.md) covers the synthetic development environment. For payment, access or deployment work consult [docs/integration-rules.md](docs/integration-rules.md) and the relevant workflow/readiness or release record.
- Keep Stripe and Mercado Pago independent. Preserve the original order, authoritative payment, capacity, one paid folio per registration and kit custody. Use the current SQL/RPC contract; add only forward migrations.
- Use npm run check for quick feedback, npm run test:feature -- registration (or another listed feature) for focused unit tests, and npm run verify for release-candidate verification. Use npm run schema -- <name> to locate current database contracts.
- Use synthetic data; keep credentials outside source and logs. Preserve local work and the integrated candidate. A production or staging deployment needs explicit target authorization; release preparation is read-only.
- Record operational acceptance in docs/implementation-readiness.json. A passing test or prior deployment does not accept a new release.

## ACTV design identity

- For any UI work, start with [the staged identity and comparison procedure](docs/visual-identity.md). Record the reference route and running revision before choosing styles.
