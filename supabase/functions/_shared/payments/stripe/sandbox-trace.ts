import { HttpError, liveMode, rpc } from '../../http.ts';
import { objectId, type Stripe } from './stripe.ts';

// Fail closed even if a production deployment was accidentally configured with
// a test key. Only the enrolled staging backend or a local rehearsal may run.
export function sandboxTraceEnabled() {
  if (liveMode()) return false;
  const url = Deno.env.get('SUPABASE_URL');
  return url === 'https://fwbvbppwixzbearrlsza.supabase.co' ||
    /^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(url ?? '');
}

type FeeReturn = { id: string; amount: number; balance: string | null };
type ChargeEvidence = Pick<Stripe.Charge, 'id' | 'livemode' | 'currency' | 'application_fee' | 'application_fee_amount'>;

function check(condition: unknown): asserts condition {
  if (!condition) throw new HttpError(409, 'stripe_commission_mismatch');
}

// The calling handler already loaded the original capture under its connected
// account. ACTV's application fee and returns belong to the platform context.
export async function commissionEvidence(stripe: Stripe, seller: string, charge: ChargeEvidence) {
  check(!charge.livemode && charge.currency === 'mxn');
  const id = objectId(charge.application_fee);
  if (!id) throw new HttpError(409, 'stripe_commission_evidence_missing');
  const fee = await stripe.applicationFees.retrieve(id);
  check(!fee.livemode && fee.id === id && objectId(fee.account) === seller &&
    objectId(fee.charge) === charge.id && fee.currency === charge.currency &&
    Number.isSafeInteger(fee.amount) && fee.amount > 0 && fee.amount === charge.application_fee_amount &&
    Number.isSafeInteger(fee.amount_refunded) && fee.amount_refunded >= 0 && fee.amount_refunded <= fee.amount);
  const returns: FeeReturn[] = [];
  if (fee.amount_refunded || fee.refunds.has_more || fee.refunds.data.length) {
    // Do not use just the first embedded page; the platform may reverse
    // a fee in multiple installments independently of participant refunds.
    const seen = new Set<string>();
    for await (const reversal of stripe.applicationFees.listRefunds(id, { limit: 100 })) {
      check(objectId(reversal.fee) === id && reversal.currency === fee.currency &&
        !seen.has(reversal.id) && Number.isSafeInteger(reversal.amount) && reversal.amount > 0);
      seen.add(reversal.id);
      returns.push({
        id: reversal.id,
        amount: reversal.amount,
        balance: objectId(reversal.balance_transaction),
      });
    }
  }
  check(returns.reduce((sum, row) => sum + row.amount, 0) === fee.amount_refunded);
  return {
    live_mode: false,
    account: seller,
    charge: charge.id,
    id,
    currency: fee.currency,
    amount: fee.amount,
    balance: objectId(fee.balance_transaction),
    refunded: fee.amount_refunded,
    returns,
  };
}

type StatementLine = {
  id: string;
  source: string | null;
  amount: number;
  fee: number;
  net: number;
  currency: string;
  type: string;
};

export async function stageStatement(
  stripe: Stripe,
  account: string,
  payoutId: string,
  save: typeof rpc = rpc,
) {
  const args = { p_account_id: account, p_payout_id: payoutId };
  let page: StatementLine[] = [];
  const identities = new Set<string>();
  for await (const line of stripe.balanceTransactions.list(
    { payout: payoutId, limit: 100 },
    { stripeAccount: account },
  )) {
    if (identities.has(line.id) || line.currency !== 'mxn' || ![line.amount, line.net, line.fee].every(Number.isSafeInteger) ||
      line.amount - line.fee !== line.net) throw new HttpError(409, 'stripe_statement_mismatch');
    page.push({
      id: line.id,
      source: objectId(line.source),
      amount: line.amount,
      fee: line.fee,
      net: line.net,
      currency: line.currency,
      type: line.type,
    });
    identities.add(line.id);
    if (page.length === 100) {
      await save('actv_sandbox_payout_page', { ...args, p_lines: page, p_final_count: null });
      page = [];
    }
  }
  // The last write is the only completion signal, even on exact page boundaries.
  if (!identities.size) throw new HttpError(409, 'empty_payout_statement');
  await save('actv_sandbox_payout_page', { ...args, p_lines: page, p_final_count: identities.size });
}

// ACTV platform credentials only. Never carry the connected seller's options
// over to this request. Keep the debit separate even when Stripe lists it.
export async function platformStatement(stripe: Stripe, id: string) {
  const payout = await stripe.payouts.retrieve(id);
  check(payout.id === id && !payout.livemode && payout.automatic && payout.currency === 'mxn' &&
    Number.isSafeInteger(payout.amount) && payout.amount > 0);
  const header = {
    id, live_mode: false, automatic: true, amount: payout.amount, currency: payout.currency,
    state: payout.status, reconciliation: payout.reconciliation_status,
  };
  if (payout.status === 'failed' || payout.status === 'canceled') return header;
  check(payout.status === 'paid' && payout.reconciliation_status === 'completed');
  const debit = objectId(payout.balance_transaction);
  check(debit);
  const transfer = await stripe.balanceTransactions.retrieve(debit);
  check(transfer.id === debit && transfer.type === 'payout' && objectId(transfer.source) === id &&
    transfer.amount === -payout.amount && transfer.net === -payout.amount &&
    transfer.fee === 0 && transfer.currency === 'mxn');
  const lines = [];
  const seen = new Set<string>();
  let total = 0;
  for await (const line of stripe.balanceTransactions.list({ payout: id, limit: 100 })) {
    check(!seen.has(line.id) && line.currency === 'mxn' &&
      [line.amount, line.fee, line.net].every(Number.isSafeInteger) && line.amount - line.fee === line.net);
    seen.add(line.id);
    const source = objectId(line.source);
    if (line.id === debit) {
      check(source === id && line.type === 'payout' && line.net === transfer.net && line.fee === 0);
      continue;
    }
    check(source !== id && line.type !== 'payout');
    total += line.net;
    lines.push({
      id: line.id, source, type: line.type, currency: line.currency,
      amount: line.amount, fee: line.fee, net: line.net,
    });
  }
  check(Number.isSafeInteger(total) && total === payout.amount);
  return { ...header, debit, lines };
}
