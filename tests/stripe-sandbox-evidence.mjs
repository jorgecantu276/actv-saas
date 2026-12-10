import assert from 'node:assert/strict';

const key = process.env.ACTV_STRIPE_SANDBOX_SECRET_KEY;
const connected = process.env.ACTV_STRIPE_SANDBOX_CONNECTED_ACCOUNT;
const intentId = process.env.ACTV_STRIPE_SANDBOX_PAYMENT_INTENT;
const amount = Number(process.env.ACTV_STRIPE_EXPECTED_AMOUNT_MINOR ?? 35000);
const commission = Number(process.env.ACTV_STRIPE_EXPECTED_FEE_MINOR ?? 1500);
if (!/^(sk|rk)_test_\S+$/.test(key ?? '') || !/^acct_[A-Za-z0-9]+$/.test(connected ?? '') ||
  !/^pi_[A-Za-z0-9]+$/.test(intentId ?? '') || !Number.isSafeInteger(amount) ||
  !Number.isSafeInteger(commission) || commission <= 0 || amount <= commission) {
  throw new Error('Provide a test-only platform key, connected account, PaymentIntent and valid MXN cent amounts.');
}

async function read(path, account) {
  const response = await fetch(`https://api.stripe.com/v1/${path}`, {
    headers: { Authorization: `Bearer ${key}`, ...(account ? { 'Stripe-Account': account } : {}) },
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) throw new Error(`Stripe GET failed (${response.status}). Request ${response.headers.get('request-id') ?? 'unknown'}.`);
  return response.json();
}

const organizer = await read(`accounts/${connected}`);
assert.equal(organizer.id, connected);
assert.equal(organizer.country, 'MX');
const intent = await read(`payment_intents/${intentId}?expand%5B%5D=latest_charge`, connected);
assert.equal(intent.livemode, false);
assert.equal(intent.metadata?.actv_flow, 'elements');
assert.equal(intent.metadata?.actv_channel, 'online');
assert.equal(intent.status, 'succeeded');
assert.equal(intent.currency, 'mxn');
assert.equal(intent.amount_received, amount);
const charge = intent.latest_charge;
assert.ok(charge?.id?.startsWith('ch_') && charge.captured && charge.paid && !charge.livemode);
assert.equal(charge.payment_intent, intentId);
assert.equal(charge.amount_captured, amount);
const challenge = charge.payment_method_details?.card?.three_d_secure;
assert.equal(challenge?.authentication_flow, 'challenge');
assert.equal(challenge?.result, 'authenticated');

let fee;
const deadline = Date.now() + 60_000;
while (Date.now() < deadline) {
  const result = await read(`application_fees?charge=${encodeURIComponent(charge.id)}&limit=2`);
  assert.ok(result.data.length <= 1 && !result.has_more, 'Duplicate application fee');
  fee = result.data[0];
  if (fee?.balance_transaction) break;
  await new Promise(resolve => setTimeout(resolve, 3_000));
}
assert.ok(fee?.balance_transaction, 'The platform fee balance entry has not appeared');
assert.equal(fee.livemode, false);
assert.equal(fee.charge, charge.id);
assert.equal(fee.account, connected);
assert.equal(fee.currency, 'mxn');
assert.equal(fee.amount, commission);
assert.equal(fee.amount_refunded, 0);
const movement = await read(`balance_transactions/${encodeURIComponent(fee.balance_transaction)}`);
assert.equal(movement.source, fee.id);
assert.equal(movement.type, 'application_fee');
assert.equal(movement.currency, 'mxn');
assert.equal(movement.amount, commission);
console.log(JSON.stringify({ mode: 'sandbox', authentication: challenge.authentication_flow,
  result: challenge.result, receivedMinor: amount, platformCreditMinor: commission,
  creditStatus: movement.status, paymentIntent: intentId, charge: charge.id, fee: fee.id,
  balanceTransaction: movement.id }, null, 2));
