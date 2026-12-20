# Local development

Use Node 24.22.2, Git and Docker with Linux containers, then npm ci. For the signed-in app, create an ignored .env.local with the following keys bound to an approved isolated Supabase project using synthetic data:

- NEXT_PUBLIC_SUPABASE_URL
- NEXT_PUBLIC_SUPABASE_ANON_KEY
- SUPABASE_SERVICE_ROLE_KEY (server only)
- ACTV_PUBLIC_RACE_MODE=test
- ACTV_STAFF_ORIGIN and ACTV_LEGACY_WORDPRESS_ORIGIN when exercising those integrations

Keep the legacy store on its reviewed distinct origin when provisioning production. Keep provider credentials in the appropriate Edge secret store. Consult [release delivery](release-delivery.md) for the target-bound configuration.

Start loopback development with npm run dev -- --hostname 127.0.0.1. Run npm run typecheck, npm run lint and npm run test:unit for focused feedback. Install the Chromium test browser with node node_modules/playwright/cli.js install --only-shell chromium and the focused compatibility engines with node node_modules/playwright/cli.js install firefox webkit (Linux also uses --with-deps), then npm run verify from a clean checkout to exercise the disposable financial database, full Auth/REST/Storage and browser tests. The verification supplies synthetic configuration and cleans up its owned resources.

Production backup, provider, device, release approval and reopening sales remain separate documented operational gates.

## Focused checks and agent setup

- npm run check runs lint, TypeScript and all discovered unit tests. npm run test:feature -- registration selects the tests for that feature; if none exist, use the isolated integration suite. npm run verify remains the full exact-source candidate check.
- npm run schema -- actv_catalog searches the compact effective database index; append --definition to inspect the current definition when .verification/effective-schema.json exists. The synthetic rehearsal validates the index and shared/supabase/database.types.ts against the applied public schema. Use the generated Database type for new Supabase clients and read only the contract needed. When a forward migration changes the schema, inspect the generated inventory and types in .verification, then run npm run schema -- --write before repeating verification. Existing entries in ops/migration-lock.json are immutable; append new entries as migrations are accepted on staging.
- Use the same Node version and npm ci in Codex Cloud, Claude Code or Copilot. Install the browsers only for browser tasks. Keep development environments synthetic. The optional ACTV maintenance skill guides CI diagnosis and docs checks on demand. Copilot's setup workflow uses the same Node version and quick check; no agent needs hosting credentials to develop or verify. Scheduled dependency PRs are grouped; review provider and framework updates before merging.
