# Local development

Install Node.js 24 and run `npm ci` from the repository root. Copy the environment example to the ignored `.env.local` file and bind the app to loopback.

```sh
# macOS or Linux
cp .env.example .env.local
npm run dev -- --hostname 127.0.0.1
```

```powershell
# Windows PowerShell
Copy-Item .env.example .env.local
npm run dev -- --hostname 127.0.0.1
```

Open [Mi ACTV](http://127.0.0.1:3000/mi-actv) or [Operaciones](http://127.0.0.1:3000/operaciones) to verify the signed-out screens. The example uses placeholders and a loopback backend URL. A race catalog, sign-in, and transactional flows require a backend.

For functional development, use an isolated Supabase environment with the ACTV baseline and migrations applied, synthetic records, and only sandbox provider accounts. Set its URL, client key, and service-role key in `.env.local`. Keep the service-role key server-side and the public race mode in test. The repository's [staging fixture guide](verification/staging-baseline.md) explains why ACTV needs the legacy baseline before applying its migrations. Keep production credentials and customer records outside local development.

Run `npm run typecheck`, `npm run lint`, and `npm run test:unit` for fast feedback. Run the full `npm run verify` from a clean worktree without a root dotenv configuration other than the example. It supplies a synthetic build environment and uses Docker to create disposable PostgreSQL and Supabase services. The committed `.env.example` is a template. The [repository map](repository-map.md) identifies each workflow's implementation and tests.
