# ACTV staging race rehearsal

Use the enrolled synthetic stage and a disposable race with sandbox provider accounts. Use the [readiness record](implementation-readiness.json) as the acceptance record. Admit each scenario only when the tested environment, source, result, evidence link, and reviewer are recorded there.

## Before the rehearsal

- Name the primary and backup ACTV operators, the payment reviewer, and the person who can pause sales. Confirm who has the tablet, PT210 printer, and configured test terminal. Agree how the primary and backup will receive and acknowledge alerts.
- Check the staging Hostinger credential and release manifest. Use the [delivery procedure](release-delivery.md) and match the hosted `/api/version` response, backend receipt, and deployed function inventory to the selected release. Record the build, project, mode, and rollback candidate. Resolve any mismatch before enabling test sales.
- Keep production sales and credentials outside the rehearsal. Use only synthetic participants and private evidence storage. Confirm the intended test accounts, staff assignments, kit-evidence rules, and paper or digital receipt access.

## Run the race

| Drill | Evidence to capture |
| --- | --- |
| Online registration | Run a hosted sandbox checkout for each provider supported by the candidate. Record the provider settlement, original order, one correctly issued folio per paid registration, and receipt. Verify the connected organizer. Where the candidate lacks a provider, leave its acceptance open and record why. |
| Counter and kit handover | Record a synthetic cash sale and a terminal test payment on the actual staff tablet. Verify the receipt and QR code, print on the race equipment, then look up the issued folio and record one kit handover. Retry the scan and check the audit trail. Reconcile the shift totals against the orders. |
| Payment recovery | Exercise a controlled sandbox failure or postponed confirmation. Verify that pending or failed orders issue zero folios, and that reconciliation of a valid late payment recovers the original order and correctly issues its folios. Verify the receipt and fulfillment state after recovery. |
| Alerts and incident roles | Create a controlled stuck order or missed worker heartbeat in the synthetic environment. Confirm that the primary receives the alert and the backup gets the agreed escalation. Demonstrate pausing new sales while callbacks, order lookup, and reconciliation remain available. |
| Restore and recovery | Restore the database and test kit evidence into an isolated recovery target. Record the recovery point and elapsed time. Reconcile orders after that point, including the original cash entries, so staff can account for accepted orders without issuing replacement folios. |

Attach sanitized evidence to the existing readiness entries. Record the source SHA, environment, timestamp, operator, supporting run or receipt, observed result, and any open issue. Leave work without an observed result open. A passed rehearsal supports the release decision for its exact tested source and target.
