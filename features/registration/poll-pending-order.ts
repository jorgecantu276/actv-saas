// One request at a time. Reconnection queues one immediate check of the same
// order if a request is already in flight. The caller decides when to stop.
export function pollPendingOrder(checkOrder: (signal: AbortSignal) => Promise<boolean>) {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let retries = 0;
  let inFlight = false;
  let checkOnReconnect = false;
  let settled = false;

  async function check() {
    if (controller.signal.aborted || settled || inFlight) return;
    clearTimeout(timer);
    inFlight = true;
    let shouldRetry: boolean;
    try {
      shouldRetry = await checkOrder(controller.signal);
    } finally {
      inFlight = false;
    }
    if (!shouldRetry || controller.signal.aborted) {
      settled = true;
      return;
    }
    if (checkOnReconnect) {
      checkOnReconnect = false;
      void check();
    } else {
      timer = setTimeout(check, Math.min(4000 * 2 ** retries++, 20_000));
    }
  }

  const onOnline = () => {
    retries = 0;
    if (inFlight) checkOnReconnect = true;
    else void check();
  };
  const onVisible = () => { if (!document.hidden) onOnline(); };
  window.addEventListener('online', onOnline);
  document.addEventListener('visibilitychange', onVisible);
  void check();
  return () => {
    controller.abort();
    clearTimeout(timer);
    window.removeEventListener('online', onOnline);
    document.removeEventListener('visibilitychange', onVisible);
  };
}
