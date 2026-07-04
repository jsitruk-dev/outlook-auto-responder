/**
 * Bounded in-memory dedupe set. Graph can deliver the same notification more
 * than once; we process each message id at most once per process lifetime.
 *
 * This is a best-effort fast path. The durable backstop against double-sends is
 * the per-thread / per-sender reply caps enforced from the audit log, which
 * survive restarts.
 */
const MAX = 5000;
const seen = new Set<string>();
const order: string[] = [];

/** Returns true if this id was already seen; otherwise records it and returns false. */
export function alreadyProcessed(id: string): boolean {
  if (seen.has(id)) return true;
  seen.add(id);
  order.push(id);
  if (order.length > MAX) {
    const evict = order.shift();
    if (evict) seen.delete(evict);
  }
  return false;
}
