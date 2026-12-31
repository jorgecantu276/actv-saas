import assert from 'node:assert/strict';

// One real synthetic capture from this suite, a second race on the same
// connected seller, a buyer refund and a platform fee reversal. Cents only.
export async function checkRaceTrace({ rpc, db, actor, outsider, event, otherEvent, order, account, charge, otherCharge }) {
  const report = (who = actor, race = event) => rpc('actv_sandbox_race_trace', [who, race]);
  const save = (proof, user = actor) => rpc('actv_sandbox_save_commission', [user, order, JSON.stringify(proof)]);
  const selected = summary => summary.seller_payouts.find(row => row.payout_id === payout);
  const page = (lines, count, seller = account, payout = 'po_shared') =>
    rpc('actv_sandbox_payout_page', [seller, payout, JSON.stringify(lines), count]);
  const line = (id, source, type, amount, fee = 0) =>
    ({ id: 'txn_' + id, source, type, amount, fee, net: amount - fee, currency: 'mxn' });
  const payout = 'po_shared';
  const statement = [
    line('sale', charge, 'charge', 50000, 3275),
    line('credit', charge, 'application_fee_refund', 1500),
    line('buyer', 're_trace', 'refund', -50000),
    line('second', otherCharge, 'charge', 50000, 1775),
    line('transfer', payout, 'payout', -46450),
  ];
  const fee = (returns) => ({
    live_mode: false, account, charge, currency: 'mxn', id: 'fee_test1', amount: 1500,
    balance: 'txn_platform1', refunded: returns.reduce((sum, x) => sum + x.amount, 0), returns,
  });
  const partial = { id: 'fr_part', amount: 500, balance: 'txn_reversal1' };
  const rest = { id: 'fr_rest', amount: 1000, balance: 'txn_reversal2' };
  await assert.rejects(report(outsider), { code: '42501' });
  await assert.rejects(rpc('actv_sandbox_race_trace', [actor, event], actor), { code: '42501' });
  // re_prior was already finalized as failed by the recovery test. A late
  // replay must not change that fact or generate a second seller debit.
  assert.equal((await report()).unlinked_refunds, 0);
  const { provider_payment_id: payment } = (await db.query(
    'select provider_payment_id from actv_payments.captures where order_id=$1', [order])).rows[0];
  await rpc('actv_record_adjustment',[account,false,'re_trace','refund',payment,50000,'mxn','succeeded']);
  const evidence = await report();
  const findFee = summary => summary.platform_fees.find(row => row.order_id === order);
  assert.equal(findFee(evidence).expected, 1500);
  assert.equal(findFee(evidence).observed, null);
  assert.equal(evidence.platform_net_as_observed, null);
  assert.equal(evidence.unlinked_charges, 1);
  assert.equal(evidence.unlinked_refunds, 1);
  assert.equal(selected(evidence), undefined);
  await rpc('actv_record_settlement', [account,false,payout,46450,'mxn','paid','[]']);
  await page(statement.slice(0,2), null);
  const incomplete = await report();
  assert.equal(selected(incomplete).component_status, 'unverified_import');
  assert.equal(findFee(incomplete).observed, null, 'a charge-sourced seller credit cannot establish the ACTV fee');
  await assert.rejects(page(statement.slice(2), 6), { code: '23514' });
  assert.equal(selected(await report()).line_count, 2, 'failed final page rolls back');
  await page(statement, 5);
  await page([...statement].reverse(), 5);
  const complete = await report();
  const batch = selected(complete);
  assert.equal(complete.seller_payouts.length, evidence.seller_payouts.length+1);
  assert.equal(batch.line_count, 5);
  assert.equal(batch.ledger, 0);
  assert.equal(batch.funding, 46450);
  assert.equal(batch.debit, -46450);
  assert.equal(batch.selected_net, -1775);
  assert.equal(batch.outside_or_unallocated_net, 48225);
  assert.equal(batch.funding_variance, 0);
  assert.equal(batch.component_status, 'balanced');
  assert.equal(batch.bank_status, 'missing');
  assert.equal(batch.bank_variance, null);
  assert.equal(complete.unlinked_charges, 0);
  assert.equal(complete.unlinked_refunds, 0);
  assert.equal(complete.seller_movements.filter(x => x.id === order).length, 2);
  assert.equal(complete.seller_movements.find(m => m.id === order && m.kind === 'charge').lines.length, 2);
  assert.equal(complete.seller_movements.find(m => m.id === order && m.kind === 'refund').amount, -50000);
  const other = await report(actor, otherEvent);
  assert.equal(selected(other).selected_net, 48225);
  assert.ok(!JSON.stringify(other).includes(order));
  await assert.rejects(page([{ ...statement[0], source: otherCharge }], 5), { code: '23514' });
  await assert.rejects(page([{ ...statement[1], currency: 'usd' }], 5), { code: '22023' });
  await assert.rejects(page([{ ...statement[4], net: -50000, amount: -50000 }], 5), { code: '22023' });
  await assert.rejects(page(statement,5,'acct_foreign'), { code: 'P0002' });
  await assert.rejects(page(statement,5,account,'po_unknown'), { code: 'P0002' });
  await assert.rejects(save(fee([]),outsider), { code: '42501' });
  for (const diff of [{ account:'acct_other' },{ charge:'ch_other' },{ currency:'usd' },{ live_mode:true },
    { refunded:1500 },{amount:-1}]) {
    await assert.rejects(save({...fee([]),...diff}),{ code:'23514' });
  }
  await assert.rejects(save(fee([{ ...partial, balance: 'txn_platform1' }])), { code: '23514' });
  await save({...fee([]),balance:null});
  assert.equal(findFee(await report()).status,'balance_pending');
  assert.equal(findFee(await report()).observed_net,null);
  await save({...fee([]),amount:1499}).then(
    () => assert.fail('cannot rewrite previously seen fee'),
    error => assert.equal(error.code,'23514')
  );
  for (const [proof, expected] of [[fee([]),1500],[fee([partial]),1000],[fee([partial,rest]),0]]) {
    await Promise.all([save(proof),save(proof)]);
    const refreshed = await report();
    assert.equal(findFee(refreshed).observed_net,expected);
    assert.equal(findFee(refreshed).fee_refunds.length,proof.returns.length);
    assert.equal(selected(refreshed).selected_net,-1775);
  }
  await assert.rejects(save(fee([partial])),{code:'23514'});
  await assert.rejects(save(fee([{...partial,amount:600},rest])),{code:'23514'});
  await assert.rejects(save({...fee([partial,rest]),id:'fee_replaced'}),{code:'23514'});
  await assert.rejects(rpc('actv_sandbox_save_commission',[actor,order,JSON.stringify(fee([]))],actor),{code:'42501'});
  await rpc('actv_match_bank',[account,false,payout,'trace-bank-fixture',46449],actor);
  const bank = selected(await report());
  assert.equal(bank.bank_status,'variance');
  assert.equal(bank.bank_variance,-1);
  assert.equal(bank.component_status,'balanced');
  const restored = await report();
  assert.equal(findFee(restored).observed_net,0);
  assert.ok(!JSON.stringify(restored).includes('trace-bank-fixture'));
  // This is a seller-level header with a bank record but no supporting
  // transactions. It must stay visible as a gap, never a guessed allocation.
  await rpc('actv_record_settlement',[account,false,'po_no_lines',46450,'mxn','paid','[]']);
  await rpc('actv_match_bank',[account,false,'po_no_lines','trace-header-only',46450],actor);
  const gaps = (await report()).seller_import_gaps.find(row=>row.account_id===account);
  assert.ok(gaps.bank_matches_without_lines>=1);
  assert.equal((await report()).seller_payouts.some(p=>p.payout_id==='po_no_lines'),false);
  // Verify the same variance as the existing manager summary. Include the
  // Matamoros midnight boundary so the assertion does not depend on UTC.
  const [day] = (await db.query("select (now() at time zone 'America/Matamoros')::date::text today")).rows;
  const summary = await rpc('actv_reconciliation',[day.today,day.today],actor);
  const original = summary.settlements.find(row=>row.account_id===account && row.payout_id===payout);
  assert.equal(original.lines_total,46450);
  assert.equal(original.variance,0);
  // Against a known account, conflicting evidence cannot move a verified
  // transaction between payouts through either the legacy or typed writer.
  await assert.rejects(rpc('actv_record_settlement',[account,false,'po_no_lines',46450,'mxn','paid',
    JSON.stringify([statement[0]])]), {code:'23514'});
  assert.equal(selected(await report()).funding,46450);
  const unrelated = line('hold',null,'reserve_transaction',-300);
  await page([unrelated],6);
  assert.equal(selected(await report()).component_status,'variance');
  await page([line('release',null,'reserve_transaction',300)],7);
  assert.equal(selected(await report()).component_status,'unallocated');
  assert.equal(selected(await report()).selected_net,-1775);
  const backfill = await report();
  assert.equal(backfill.capture_total,100000);
  assert.equal(backfill.refund_total,50000);
  assert.equal(backfill.platform_bank_amount,null);
  assert.equal(backfill.platform_net_as_observed,null, 'the second charge still lacks independent fee evidence');
  assert.equal(findFee(backfill).missing_refund_policy,true, 'an external buyer refund did not elect platform money');
  const count = await db.query('select count(*)::int n from actv_payments.sandbox_stripe_fee_returns where fee_id=$1',['fee_test1']);
  assert.equal(count.rows[0].n,2);
  // ACTV receives a combined platform payout. A reversal can be in a
  // different payout; neither payout amount is the race's commission.
  const ingest = (proof, who = actor) =>
    rpc('actv_sandbox_platform_statement', [who, JSON.stringify(proof)]);
  const deposit = (id, ref, amount, who = actor) =>
    rpc('actv_sandbox_platform_deposit', [who,id,ref,amount]);
  const entry = (id,source,type,amount,fee=0) =>
    ({ id,source,type,amount,fee,net:amount-fee,currency:'mxn' });
  const first = {
    id:'po_actv1',debit:'txn_out1',currency:'mxn',amount:2400,live_mode:false,
    automatic:true,state:'paid',reconciliation:'completed',
    lines:[
      entry('txn_platform1','fee_test1','application_fee',1500),
      entry('txn_other','ch_other','charge',1000,100),
    ],
  };
  const second = {...first,id:'po_actv2',debit:'txn_out2',amount:3500,lines:[
    entry('txn_reversal1',partial.id,'application_fee_refund',-500),
    entry('txn_reversal2',rest.id,'application_fee_refund',-1000),
    entry('txn_misc',null,'adjustment',5000),
  ]};
  const batches = async () => (await report()).platform_payouts;
  await assert.rejects(ingest(first,outsider),{code:'42501'});
  await assert.rejects(deposit(first.id,'test-01',2400,outsider),{code:'42501'});
  await assert.rejects(deposit(first.id,'test-01',2400),{code:'23514'});
  for (const diff of [{live_mode:true},{currency:'usd'},{automatic:false},{reconciliation:'in_progress'}]) {
    await assert.rejects(ingest({...first,...diff}),{code:'22023'});
  }
  await assert.rejects(ingest({...first,amount:2399}),{code:'23514'});
  await assert.rejects(ingest({...first,lines:[first.lines[0]]}),{code:'23514'});
  assert.equal((await report()).platform_unlinked,3);
  await Promise.all([ingest(first),ingest(first)]);
  await assert.rejects(ingest({...first,id:'po_other',debit:'txn_another'}),{code:'23514'});
  await assert.rejects(ingest({...first,lines:first.lines.map(x=>({...x,source:'ch_collision'}))}),{code:'23514'});
  assert.equal((await batches())[0].bank_status,'missing');
  await deposit(first.id,'test-01',2400);
  await deposit(first.id,'TEST-01',2400);
  const linked = await report();
  assert.equal(linked.platform_net_in_matched_batches,1500);
  assert.equal(linked.platform_payouts[0].other_or_unassigned,900);
  assert.equal(linked.platform_bank_amount,null);
  assert.equal(linked.platform_unlinked,2);
  assert.ok(!JSON.stringify(linked).includes('test-01'));
  await assert.rejects(ingest({...first,lines:[...first.lines,
    entry('txn_added',null,'adjustment',10),entry('txn_removed',null,'adjustment',-10)]}),{code:'23514'});
  await ingest(second);
  await assert.rejects(deposit(second.id,'TEST-01',3500),{code:'23505'});
  await deposit(second.id,'test-02',3500);
  const paidTrace = await report();
  assert.equal(paidTrace.platform_unlinked,0);
  assert.equal(paidTrace.platform_bank_amount,null,'another captured order still lacks platform evidence');
  assert.deepEqual((await report(actor,otherEvent)).platform_payouts,[]);
  assert.equal(paidTrace.platform_net_in_matched_batches,0);
  assert.equal(paidTrace.platform_payouts[1].selected_net,-1500);
  assert.equal(paidTrace.platform_payouts[1].bank_status,'matched');
  assert.equal(paidTrace.seller_net_in_imports,backfill.seller_net_in_imports);
  await ingest({...first,state:'failed'});
  assert.equal((await batches())[0].bank_status,'payout_reversed');
  assert.equal((await report()).platform_bank_amount,null);
  await assert.rejects(ingest(first),{code:'23514'});
  const third = {...first,id:'po_actv3',debit:'txn_out3',amount:1500,
    lines:[entry('txn_dummy','fee_other','application_fee',1500)]};
  await ingest(third);
  await deposit(third.id,'test-03',1499);
  assert.equal((await batches()).length,2);
  const variance = await db.query("select amount-bank_amount gap from actv_payments.sandbox_platform_batches where payout_id='po_actv3'");
  assert.equal(Number(variance.rows[0].gap),1);
  await assert.rejects(deposit(third.id,'replacement',1500),{code:'23514'});
  console.log('Stripe race trace: payout, scoped returns, platform proof, access and replay passed');
}
