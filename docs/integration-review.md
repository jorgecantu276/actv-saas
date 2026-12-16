# Integration review

The base of this branch is `3deb008e28ef9638b6251423437b143835145fea`, observed at the staging version endpoint. Its tree was verified against the hosted version response. The branch is for source review and synthetic verification.

| Source | Disposition |
| --- | --- |
| Drafts #8, #9, and #10 | Already ancestors of the deployed staging source. Keep their participant, refund, lifecycle, and provider behavior as the starting point. |
| #11 workflow layout | Reapply the moves using the deployed files, including payment, lifecycle, and achievement modules that arrived after main diverged. Keep route entry points, the WordPress paths, migrations, fixtures, and release identity overlay in place. |
| #12 dependency maintenance | Staging already pins Next.js 16.5.1. Resolve the remaining development-toolchain advisories against the staging lockfile. |
| #13 staging rehearsal and access check | Keep staging's existing target controls and artifact verification. Use the tested Hostinger build-inventory check before backend mutation. Bring over the rehearsal guide. |
| Local payment work | Bring forward reconnect polling for the existing Stripe or Mercado Pago order. Keep the deployed provider handlers, rejection states, release modes, and late-capture migration. The migration and some local handler deltas were already present on the staged source. |
| Local UI work | Review the new access and organizer service routes, palette, and navigation against the current runner, staff, and organizer flows in a separate UI change. Their working files remain in the original checkout. |

For Stripe and Mercado Pago, the browser regression reconnects once during backoff and once while a poll is pending. In each scenario, it sends duplicate online notifications and verifies one additional check of the original order and display of the folio. The browser uses intercepted responses.

Confirm the exact integrated SHA and synthetic database/browser evidence before requesting independent review. Hosted provider, physical station, recovery, operator, and cutover acceptance remain in the [readiness record](implementation-readiness.json). Keep deployments and sales activation separate from this source review.
