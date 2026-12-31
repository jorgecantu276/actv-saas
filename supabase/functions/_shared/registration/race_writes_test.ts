import assert from 'node:assert/strict';
import { raceWrite } from './race-writes.ts';

Deno.test('race writes keep confirmation and other events available, release on errors and retain FIFO', async () => {
  const started: number[] = [];
  const first = Promise.withResolvers<void>();
  const second = Promise.withResolvers<void>();
  const run = (n: number, work: Promise<void>) => raceWrite('A', 'reserve', async () => {
    started.push(n);
    await work;
  });
  const one = run(1, first.promise);
  const two = run(2, second.promise);
  const three = run(3, Promise.resolve());
  const four = run(4, Promise.resolve());
  await Promise.all([
    raceWrite('B', 'reserve', async () => started.push(5)),
    raceWrite('a', 'confirm', async () => started.push(6)),
  ]);
  assert.deepEqual(started, [1, 2, 5, 6]);
  const failed = assert.rejects(one, /unavailable/);
  first.reject(new Error('unavailable'));
  await Promise.all([failed, three, four]);
  assert.deepEqual(started, [1, 2, 5, 6, 3, 4]);
  second.resolve();
  await two;
  await run(7, Promise.resolve());
});

Deno.test('a burst of confirmations borrows only one extra slot and drains in order', async () => {
  const started: number[] = [];
  const tasks = Array.from({ length: 6 }, () => Promise.withResolvers<void>());
  const work = tasks.map((task, index) => raceWrite('busy', 'confirm', async () => {
    started.push(index);
    await task.promise;
  }));
  await Promise.resolve();
  assert.deepEqual(started, [0, 1, 2]);
  tasks[0].resolve();
  await work[0];
  assert.deepEqual(started, [0, 1, 2, 3]);
  tasks[1].resolve();
  await work[1];
  assert.deepEqual(started, [0, 1, 2, 3, 4]);
  tasks[2].resolve();
  await work[2];
  assert.deepEqual(started, [0, 1, 2, 3, 4]);
  for (const task of tasks) task.resolve();
  await Promise.all(work);
  assert.deepEqual(started, [0, 1, 2, 3, 4, 5]);
});
