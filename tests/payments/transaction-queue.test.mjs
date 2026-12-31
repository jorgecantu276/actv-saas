import test from 'node:test';
import assert from 'node:assert/strict';
import { transactionQueue } from '../../scripts/verification/transaction-queue.mjs';

test('a full single pool serves both queues and counts wait before entering the driver', async () => {
  const queue = transactionQueue(1);
  const gate = Promise.withResolvers();
  const first = queue.sale(() => gate.promise);
  const order = [];
  const record = name => at => {
    assert(at <= releasedAt);
    order.push(name);
  };
  const jobs = Array.from({ length: 8 }, (_, i) => queue.sale(record('sale'+i)));
  jobs.push(queue.scan(record('qr1')), queue.scan(record('qr2')));
  const releasedAt = performance.now();
  assert.deepEqual(order, []);
  gate.resolve();
  await Promise.all([first, ...jobs]);
  assert.deepEqual(order, ['qr1','sale0','sale1','sale2','sale3','qr2','sale4','sale5','sale6','sale7']);
});

test('no idle reservation when one class is absent and errors release capacity', async () => {
  assert.throws(() => transactionQueue(0), RangeError);
  for (const submit of ['sale','scan']) {
    const queue = transactionQueue(3);
    const gate = Promise.withResolvers();
    let count = 0;
    const jobs = Array.from({ length: 4 }, () => queue[submit](async () => {
      count++;
      await gate.promise;
      throw new Error('transaction failed');
    }));
    assert.equal(count,3);
    gate.resolve();
    const results = await Promise.allSettled(jobs);
    assert(results.every(r => r.status === 'rejected' && r.reason.message === 'transaction failed'));
    assert.equal(count,4);
    assert.equal(await queue.sale(() => 42),42);
  }
});
