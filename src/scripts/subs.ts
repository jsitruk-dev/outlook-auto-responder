/**
 * Subscription management CLI.
 *
 *   npm run subs:create   # ensure one live subscription per watched mailbox
 *   npm run subs:list     # list all subscriptions owned by this app
 *   npm run subs:delete   # delete ALL subscriptions owned by this app
 */
import {
  ensureSubscriptions,
  listSubscriptions,
  deleteSubscription,
} from "../graph/subscriptions.js";
import { log } from "../logger.js";

async function main(): Promise<void> {
  const cmd = process.argv[2];
  switch (cmd) {
    case "create": {
      const subs = await ensureSubscriptions();
      log.info("ensured subscriptions", { count: subs.length });
      break;
    }
    case "list": {
      const subs = await listSubscriptions();
      for (const s of subs) {
        log.info("subscription", {
          id: s.id,
          resource: s.resource,
          notificationUrl: s.notificationUrl,
          expires: s.expirationDateTime,
        });
      }
      log.info("total", { count: subs.length });
      break;
    }
    case "delete": {
      const subs = await listSubscriptions();
      for (const s of subs) await deleteSubscription(s.id);
      log.info("deleted all subscriptions", { count: subs.length });
      break;
    }
    default:
      log.error("unknown command", { cmd, usage: "create | list | delete" });
      process.exit(1);
  }
}

main().catch((err) => {
  log.error("subs: fatal", { error: (err as Error).message });
  process.exit(1);
});
