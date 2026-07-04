import { ensureSubscriptions, listSubscriptions } from "../graph/subscriptions.js";
import { config } from "../config.js";
import { log } from "../logger.js";

/**
 * Keeps subscriptions alive. Runs ensureSubscriptions() on start and then on an
 * interval. Renewing well ahead of the ~3-day expiry means a missed tick (or a
 * short outage) never lets a subscription lapse silently.
 */

// Check a few times a day; renewal itself just extends the window each time.
const RENEW_INTERVAL_MS = 6 * 60 * 60 * 1000; // 6h

let timer: NodeJS.Timeout | undefined;

async function tick(): Promise<void> {
  try {
    const subs = await ensureSubscriptions();
    log.info("renew tick complete", {
      count: subs.length,
      mailboxes: config.watchedMailboxes.length,
    });
  } catch (err) {
    log.error("renew tick failed", { error: (err as Error).message });
  }
}

export async function startRenewalJob(): Promise<void> {
  await tick();
  timer = setInterval(() => {
    void tick();
  }, RENEW_INTERVAL_MS);
  // Don't let the interval hold the process open on its own.
  timer.unref?.();
}

export function stopRenewalJob(): void {
  if (timer) clearInterval(timer);
}

/** Convenience used by /status. */
export async function currentSubscriptions() {
  return listSubscriptions();
}
