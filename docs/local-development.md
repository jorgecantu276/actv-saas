# Local development

Use Node 24.22.2, Git and Docker with Linux containers, then npm ci. For the signed-in app, create an ignored .env.local with the following keys bound to an approved isolated Supabase project using synthetic data:

- NEXT_PUBLIC_SUPABASE_URL
- NEXT_PUBLIC_SUPABASE_ANON_KEY
- SUPABASE_SERVICE_ROLE_KEY (server only)
- ACTV_PUBLIC_RACE_MODE=test
- ACTV_STAFF_ORIGIN and ACTV_LEGACY_WORDPRESS_ORIGIN when exercising those integrations

Keep the legacy store on its reviewed distinct origin when provisioning production. Keep provider credentials in the appropriate Edge secret store. Consult [release delivery](release-delivery.md) for the target-bound configuration.

Start loopback development with npm run dev -- --hostname 127.0.0.1. Run npm run typecheck, npm run lint and npm run test:unit for focused feedback. Install the Chromium test browser with node node_modules/playwright/cli.js install --only-shell chromium (Linux also uses --with-deps), then npm run verify from a clean checkout to exercise the disposable financial database, full Auth/REST/Storage and browser tests. The verification supplies synthetic configuration and cleans up its owned resources.

Production backup, provider, device, release approval and reopening sales remain separate documented operational gates.
