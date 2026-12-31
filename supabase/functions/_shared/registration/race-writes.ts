// Per isolate only. PostgreSQL remains the authority across workers.
// Limit writers competing for the same event row, leaving room for other races,
// reads and scans. Confirmations must never queue behind a burst of reservations.
type Lane = { active: number; waiting: Array<() => void> };
const lanes = new Map<string, Lane>();

export async function raceWrite<T>(
  eventId: string | undefined,
  phase: 'reserve' | 'confirm',
  query: () => Promise<T>,
): Promise<T> {
  if (!eventId) return query();
  const key = phase + '/' + eventId.toLowerCase();
  let lane = lanes.get(key);
  if (!lane) {
    lane = { active: 0, waiting: [] };
    lanes.set(key, lane);
  }
  // Two active writes per phase. A second wave of verified payments can
  // borrow one more slot while at least two confirmations are queued.
  const capacity = () => phase === 'confirm' && lane.waiting.length >= 2 ? 3 : 2;
  if (lane.active < 2) lane.active++;
  else await new Promise<void>(resolve => {
    lane.waiting.push(resolve);
    if (lane.active < capacity()) {
      lane.active++;
      lane.waiting.shift()!();
    }
  });

  try {
    // Exactly one database request. Never wait for a payment provider here.
    return await query();
  } finally {
    const next = lane.active <= capacity() ? lane.waiting.shift() : undefined;
    if (next) next(); // Hand the active slot directly to the oldest waiter.
    else if (--lane.active === 0) lanes.delete(key);
  }
}
