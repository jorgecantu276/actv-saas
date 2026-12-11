# ACTV integration rules

## Integrate on one reviewed candidate

- Start with current protected main. Use the active payment integration branch as a source of changes when it already contains participant, refund or worker changes. Compare commits, migration files and business behavior against the open PRs before merging or cherry-picking. Assign a reviewer and show which proposals were absorbed or superseded. Keep reviewable PRs and require fresh `verify` and `product-record` on the current branch before merging.
- Bring a parallel UI or backend change into the candidate in a focused commit. Review the overlap in checkout, receipts, sales gates, refunds, and kit pickup. Exercise the composed behavior on the integrated SHA. Record upstream PRs and cleanly account for work that stays separate.
- Keep applied migrations immutable. Order new ones after the last applied release. Test clean installation and forward upgrade with representative retained data. Keep old writers and new schema compatible during mixed versions, or plan an authorized paused-sales window. A reversal must preserve new payments, folios and kit records.

## Integrate services through narrow contracts

- Stripe and Mercado Pago each own their credentials, provider calls, webhook validation, retry and refund logic. The server fixes the provider, organizer account, amount and currency when it creates an order. A redirect or browser status cannot confirm payment. Persist provider identity, deduplicate deliveries and issue one folio per paid registration. Reconcile cash against the recorded cashier sale. Capture recovery and exception evidence for ACTV admins.
- Keep synthetic staging, provider sandbox and live credentials separate. Use bounded hosted smoke on shared Hostinger compute. Run the 1,500-buyer rehearsal on accepted isolated capacity. Verify provider, email, printer and terminal outcomes in their actual target environment.
- Store recoverable evidence with each release candidate: full Git SHA, CI run ID and attempt, target, deployment run, observed hosting build and release IDs, database migration ledger and function versions, verification scope, and decision owner. Redact secrets, customer data and kit photos.
- Follow [release delivery](release-delivery.md) for staging and production. Release preparation can be automated. A staging deploy requires explicit dispatch on the verified branch or a deliberately enabled automatic staging setting. Production requires the protected main path, separate backend evidence, a compatible recovery plan and the existing W6 gate. Opening sales is a separate operating decision.

## GitHub guidance

- [Actions variables](https://docs.github.com/en/actions/reference/workflows-and-actions/variables)
- [Workflow triggers and trust boundaries](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#workflow_run)
- [Deployment environments](https://docs.github.com/en/actions/reference/workflows-and-actions/deployments-and-environments)
- [Protected branches and required checks](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-protected-branches/about-protected-branches)
