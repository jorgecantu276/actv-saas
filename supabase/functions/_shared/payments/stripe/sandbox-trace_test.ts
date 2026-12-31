import { type Stripe } from './stripe.ts';
import { commissionEvidence, platformStatement, sandboxTraceEnabled, stageStatement } from './sandbox-trace.ts';

function equal(a: unknown, b: unknown) {
  if (JSON.stringify(a) !== JSON.stringify(b)) throw Error('unexpected trace');
}

async function rejects(job: () => Promise<unknown>) {
  let rejected = false;
  try {
    await job();
  } catch {
    rejected = true;
  }
  if (!rejected) throw Error('accepted mismatched provider proof');
}

const seller = 'acct_A';
const charge = { id: 'ch_one', livemode: false, currency: 'mxn', application_fee: 'fee_a', application_fee_amount: 4500 };
const fee = {
  id: 'fee_a', account: seller, livemode: false, charge: 'ch_one', amount: 4500, amount_refunded: 1500,
  currency: 'mxn', balance_transaction: 'txn_fee', refunds: { data: [], has_more: true },
};
const reversal = {
  id: 'fr_a', amount: 500, fee: fee.id, currency: 'mxn', balance_transaction: 'txn_first',
};

function platform(patch = {}, returns: Record<string, unknown>[] = [reversal, { ...reversal, id: 'fr_b', amount: 1000, balance_transaction: null }]) {
  return {
    applicationFees: {
      retrieve: (id: string, options?: unknown) => {
        equal([id, options], [fee.id, undefined]);
        return Promise.resolve({ ...fee, ...patch });
      },
      listRefunds: async function* (id: string, params: unknown, options?: unknown) {
        equal([id, params, options], [fee.id, { limit: 100 }, undefined]);
        for (const row of returns) yield row;
      },
    },
  } as unknown as Stripe;
}

Deno.test('fee and fee returns come from platform evidence, with missing balance IDs preserved', async () => {
  const result = await commissionEvidence(platform(), seller, charge);
  equal(result.balance, 'txn_fee');
  equal(result.returns, [
    { id: 'fr_a', amount: 500, balance: 'txn_first' },
    { id: 'fr_b', amount: 1000, balance: null },
  ]);
  equal(result.refunded, 1500);
  const observed = await commissionEvidence(platform({ amount_refunded: 0, refunds: { data: [], has_more: false } }), seller, charge);
  equal(observed.returns, []);
  equal(observed.refunded, 0);
});

Deno.test('wrong seller, charge, fee, currency, mode, incomplete fee returns or repeated ID must fail', async () => {
  for (const mismatch of [
    { account: 'acct_B' }, { charge: 'ch_other' }, { amount: 4600 }, { currency: 'usd' }, { livemode: true },
    { amount_refunded: 4501 }, { id: 'fee_different' },
  ]) {
    await rejects(() => commissionEvidence(platform(mismatch), seller, charge));
  }
  await rejects(() => commissionEvidence(platform(), seller, { ...charge, livemode: true }));
  await rejects(() => commissionEvidence(platform(), seller, { ...charge, application_fee: null }));
  for (const bad of [
    [], [reversal], [reversal, { ...reversal, amount: 1000 }],
    [{ ...reversal, amount: 1500, fee: 'fee_B' }],
    [{ ...reversal, amount: 1500, currency: 'usd' }],
  ]) await rejects(() => commissionEvidence(platform({}, bad), seller, charge));
});

function sellerStripe(count: number, broken = false, override = {}) {
  return {
    balanceTransactions: {
      list: async function* (params: unknown, options: unknown) {
        equal(params, { payout: 'po_test', limit: 100 });
        equal(options, { stripeAccount: seller });
        for (let n = 0; n < count; n++) {
          yield { id: 'txn_' + n, source: { id: 'ch_seller' }, amount: 30000, fee: 6275, net: 23725, currency: 'mxn', type: 'charge', ...override };
        }
        if (broken) throw Error('provider interrupted');
      },
    },
  } as unknown as Stripe;
}

Deno.test('seller statement import marks only exhausted streams complete and supports exact page boundaries', async () => {
  for (const count of [1, 99, 100, 101, 200, 203]) {
    const pages: Record<string, unknown>[] = [];
    await stageStatement(sellerStripe(count), seller, 'po_test', (method, params) => {
      equal(method, 'actv_sandbox_payout_page');
      pages.push({ ...params, p_lines: structuredClone(params.p_lines) });
      return Promise.resolve(undefined as never);
    });
    equal(pages.map(p => p.p_final_count), [...Array(Math.floor(count / 100)).fill(null), count]);
    equal(pages.flatMap(p => p.p_lines).length, count);
    equal(pages.every(p => p.p_account_id === seller && p.p_payout_id === 'po_test'), true);
  }
  const saved: unknown[] = [];
  for (const stream of [sellerStripe(0), sellerStripe(101, true)]) {
    await rejects(() => stageStatement(stream, seller, 'po_test', (_name, params) => {
      saved.push(params.p_final_count);
      return Promise.resolve(undefined as never);
    }));
  }
  equal(saved, [null]);
});

Deno.test('reject invalid seller movements before completing a statement', async () => {
  for (const override of [{ id: 'txn_repeat' }, { currency: 'usd' }, { net: 23726 }]) {
    let writes = 0;
    await rejects(() => stageStatement(sellerStripe(2, false, override), seller, 'po_test', () => {
      writes++;
      return Promise.resolve(undefined as never);
    }));
    equal(writes, 0);
  }
});

Deno.test('only test mode on an enrolled or local backend may trace payments', () => {
  const original = ['ACTV_STRIPE_MODE', 'SUPABASE_URL'].map(key => [key, Deno.env.get(key)] as const);
  try {
    Deno.env.set('SUPABASE_URL', 'http://localhost:54321');
    Deno.env.set('ACTV_STRIPE_MODE', 'live');
    equal(sandboxTraceEnabled(), false);
    Deno.env.set('ACTV_STRIPE_MODE', 'test');
    equal(sandboxTraceEnabled(), true);
    Deno.env.set('SUPABASE_URL', 'https://other.invalid');
    equal(sandboxTraceEnabled(), false);
  } finally {
    for (const [key, value] of original) {
      if (value === undefined) Deno.env.delete(key);
      else Deno.env.set(key, value);
    }
  }
});

Deno.test('platform payout uses unscoped reads, verifies debit and accepts a shared statement only once', async () => {
  const payout = {
    id: 'po_test', livemode: false, currency: 'mxn', automatic: true, status: 'paid',
    reconciliation_status: 'completed', amount: 2500, balance_transaction: 'txn_debit',
  };
  const debit = { id: 'txn_debit', source: payout.id, amount: -2500, fee: 0, net: -2500, type: 'payout', currency: 'mxn' };
  const credit = { id: 'txn_A', source: 'fee_one', amount: 1500, fee: 0, net: 1500, type: 'application_fee', currency: 'mxn' };
  const other = { ...credit, id: 'txn_B', source: 'ch_test', amount: 1100, fee: 100, net: 1000, type: 'charge' };
  function stub(header = {}, lines = [debit, credit, other], transfer = debit) {
    return {
      payouts: { retrieve(...args: unknown[]) {
        equal(args, [payout.id]);
        return { ...payout, ...header };
      } },
      balanceTransactions: {
        retrieve(...args: unknown[]) {
          equal(args, [debit.id]);
          return transfer;
        },
        list: async function* (...args: unknown[]) {
          equal(args, [{ payout: payout.id, limit: 100 }]);
          yield* lines;
        },
      },
    } as unknown as Stripe;
  }
  const proof = await platformStatement(stub(), payout.id);
  equal('lines' in proof && proof.lines.map(l => l.id), ['txn_A', 'txn_B']);
  for (const change of [{ livemode: true }, { automatic: false }, { id: 'po_other' }, { currency: 'usd' },
    { status: 'pending' }, { reconciliation_status: 'in_progress' }]) {
    await rejects(() => platformStatement(stub(change), payout.id));
  }
  for (const lines of [[credit], [other, credit, other], [credit, { ...other, currency: 'usd' }]]) {
    await rejects(() => platformStatement(stub({}, lines), payout.id));
  }
  await rejects(() => platformStatement(stub({}, undefined, { ...debit, source: 'po_wrong' }), payout.id));
  equal((await platformStatement(stub({ status: 'failed' }), payout.id)).state, 'failed');
});
