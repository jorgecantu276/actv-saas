# Contributing to ACTV

Start with [local development](docs/local-development.md) and the [workflow map](docs/repository-map.md). Make a branch from current `main`, and keep the pull request focused on one workflow. Describe what changed, who is affected, and which checks you ran. Keep behavior changes in a separate pull request from broad file moves when they can be reviewed independently.

Run the checks for the affected workflow. The candidate verification job also exercises the production build and synthetic database and browser flows. For payment, authentication, schema, or delivery changes, ask for an independent maintainer to review the exact commit that passed CI. Changes affecting race operations need an operator to verify the workflow during the staged rehearsal.

Use the [release procedure](docs/release-delivery.md) to track the step from source verification to staging, installation, and operational approval. Record launch and recovery evidence in the [readiness record](docs/implementation-readiness.json).
