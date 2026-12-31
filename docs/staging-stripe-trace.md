# Stripe race close · local staging candidate

Scope is a read-only Stripe inspection with local database ingestion. All monetary fields use signed MXN centavos. Only a manager via actv-admin-payments can invoke these actions on the enrolled test project or loopback in test mode. The SQL routines require service role. Never send provider secrets or raw buyer details in these actions.

## Finance and engineering checks

1. Call `stripe-race-trace` with eventId. Review exceptions, seller movements without statement lines and seller import gaps. Unknown lines remain outside the selected allocation.
2. For a connected automatic payout, call `refresh-stripe-payout` with orderId and payoutId. Re-read the trace. Verify the original account, payout currency, final page count, funding, payout debit and bank amount separately. A partial stream requires replay from the beginning. Previously stored records can be enriched with missing evidence, conflicting evidence fails.
3. Call `inspect-stripe-commission` with orderId. Compare expected terms against Stripe's platform application fee and its individual fee returns. A buyer refund request or a connected-account credit cannot establish a platform reversal. Missing balance IDs leave net unknown. Recheck after further refunds. Check platform deposits independently.
4. For the reference shared statement, 23,725 + 4,500 − 30,000 = −1,775 for this race. Another race contributes 28,225, giving 26,450 funded. The payout debit of −26,450 clears that batch. Check the bank independently. These numbers are acceptance inputs. Local tests use synthetic sales.

## Race-close evidence · read-only staging recheck

Source 4ac9300, same synthetic race. Exact connected account, test mode, original charge or refund ID and signed amount linked all four charges and both successful refunds. Dates below are statement recording dates in UTC. Amounts are MXN.

| Recorded | This race | Other or unallocated | Seller payout | Bank |
|---|---:|---:|---:|---|
| Dec 26 | −17.75 | 282.25 | 264.50 | Missing |
| Dec 27 | 237.25 | 0.00 | 237.25 | Missing |
| Dec 28 | 389.50 | −5.86 | 383.64 | Missing |
| Total | 609.00 | 276.39 | 885.39 | Unverified |

The Dec 27 statement contains the first missing 300 charge. Dec 28 contains two 300 charges, one −100 refund and a +15 seller credit. Dec 26 contains the earlier 300 charge, +45 credit and −300 refund. All three funding totals agree with the headers and the three payout debits clear them. The race contributed 1,200 − 400 − 251 + 60 = 609. The two credits share charge sources. They do not independently establish platform fee reversals. The older MXN 16 and 50 bank matches without lines were recorded Dec 16 before the first race capture on Dec 19. Keep these seller-level gaps separate.

## Platform workflow · local candidate

4. Use `refresh-stripe-platform-payout` with eventId and a known ACTV payoutId. Supply a test automatic MXN payout with completed reconciliation. Stripe reads use the platform context. The debit is checked independently. Import the full paginated breakdown atomically, including unrelated signed entries in the funding check. A later failed or canceled status withdraws matching credit. Manual payouts and other currencies require independent review.
5. Use `match-stripe-platform-deposit` with eventId, payoutId, a unique non-sensitive bank transaction reference in reference, and amount in positive MXN centavos. This is a manager's statement entry. It is not a bank feed. A one-cent difference is a variance. A mismatched record is preserved and needs audited correction. Never enter a seller reference or copy an amount from Stripe as bank proof.
6. Recheck `stripe-race-trace`. A platform fee or reversal must match its balance ID, original source, type and signed amount. A batch can fund multiple races. The linked amount uses the selected lines' net, and the rest stays unassigned to this race. A deposit can contain other activity covering negative ACTV reversals. The partial matched sum excludes missing or reversed batches. The complete race amount stays null for missing observations, unresolved fee reviews or unmatched deposits. Reinspect the fee after any refund and refresh the payout before close. No automatic close or money movement.

## Open gates

- C01 · All four formerly missing movements now have original staging statement links. Recheck against newly imported typed Stripe statements before sign-off.
- C02 · Finance needs original ACTV fee and fee-return references, balance records and separate platform bank evidence. The modeled MXN 60 after returns is unverified. The local platform importer needs a staging payout ID, Stripe test access, and independent deposit evidence.
- C03 · Finance needs three seller bank records and an explanation of the MXN −5.86 remainder. Investigate the two older headers separately.
- B02 · Preserve separate Mercado Pago evidence blockers.
- Next · Record cash disposition for the three balanced shifts and verify deposits. Retain kit and folio exceptions in the race-close register.
- Release · Local tests use synthetic credentials and fixtures. Supabase container schema/type regeneration, hosted staging verification and independent provider evidence remain pending. No deployment is authorized by this record.
