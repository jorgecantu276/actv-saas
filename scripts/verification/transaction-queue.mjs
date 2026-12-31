// Admission for a single locally owned transaction pool. A task must encompass
// acquisition, COMMIT or ROLLBACK and release. Do not hold a slot over HTTP.
export function transactionQueue(size) {
  if (!Number.isSafeInteger(size) || size < 1) throw new RangeError('Invalid connection budget');
  const sales = [], scans = [];
  let active = 0;
  // A waiting scan gets at least every fifth free slot. If both classes are
  // queued, four out of five go to checkout. Idle capacity is never reserved.
  let salesSinceScan = 4;

  async function drain() {
    if (active >= size || (!sales.length && !scans.length)) return;
    const scan = scans.length > 0 && (!sales.length || salesSinceScan >= 4);
    salesSinceScan = scan ? 0 : Math.min(4, salesSinceScan + 1);
    const job = (scan ? scans : sales).shift();
    active++;
    try {
      job.resolve(await job.run(job.queuedAt));
    } catch (error) {
      job.reject(error);
    } finally {
      active--;
      void drain();
    }
  }

  const submit = (queue, run) => new Promise((resolve, reject) => {
    queue.push({ run, resolve, reject, queuedAt: performance.now() });
    void drain();
  });
  return { sale: run => submit(sales, run), scan: run => submit(scans, run) };
}
