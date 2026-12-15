# ACTV

ACTV runs public race discovery and registration, private runner attendance, organizer tools, and in-person race operations. It covers checkout, paid folios, receipts, payment recovery, staff access, and kit handover. The merchandise store continues to run on WordPress.

Start with the [repository map](docs/repository-map.md) to find a workflow's routes, implementation, tests, and operating guides. The [project scope](docs/project-scope.md), [implementation plan](docs/implementation-plan.md), and [readiness record](docs/implementation-readiness.json) track what is in scope and what has been accepted.

## Develop and verify

Use Node 24 and install the locked dependencies with `npm ci`. See [local development](docs/local-development.md) for a first run and isolated backend setup.

Run `npm run lint`, `npm run typecheck`, and `npm run test:unit` for fast checks. For a production build, supply the app variables for the intended environment and run `npm run build`. The full verification command supplies its own synthetic build configuration.

To reproduce CI, start Docker with Linux containers and install the browser with `node node_modules/playwright/cli.js install --only-shell chromium`. On Linux add `--with-deps`. Then run `npm run verify`. It runs the app build, Edge tests, and workflow contracts against disposable PostgreSQL and Supabase services. It uses synthetic data and writes evidence to `.verification/`.

## Delivery and release readiness

The [source manifest](ops/source-candidate.json) lists the supported candidate and remaining gates. Use `node ops/status.mjs` to see source, CI, publication, and recorded installation status. See the [delivery procedure](docs/release-delivery.md) for artifact preparation, staging, production approval, and recovery.

Local verification covers the app and backend contracts. Hosted provider, physical device, recovery, and cutover acceptance are tracked in the [readiness record](docs/implementation-readiness.json).
