<!-- BEGIN:nextjs-agent-rules -->
# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` before writing any code. Heed deprecation notices.
<!-- END:nextjs-agent-rules -->

# ACTV code placement

Follow the [repository map](docs/repository-map.md) when adding or moving code. Keep route entry points in `app/`, production implementation in `features/<workflow>/`, and workflow checks under `tests/<workflow>/`. Keep Supabase function entry points and chronological migrations at their platform paths.
