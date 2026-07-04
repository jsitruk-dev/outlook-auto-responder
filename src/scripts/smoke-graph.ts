/**
 * Phase 1 smoke test: prove app-only auth + RBAC mailbox scoping work by
 * reading the latest inbox message from each watched mailbox.
 *
 *   npm run smoke:graph
 */
import { config } from "../config.js";
import { getLatestInboxMessage } from "../graph/client.js";
import { log } from "../logger.js";

async function main(): Promise<void> {
  log.info("smoke: starting", { mailboxes: config.watchedMailboxes });
  let ok = 0;
  for (const mailbox of config.watchedMailboxes) {
    try {
      const msg = await getLatestInboxMessage(mailbox);
      if (!msg) {
        log.warn("smoke: mailbox reachable but inbox empty", { mailbox });
      } else {
        log.info("smoke: read latest message", {
          mailbox,
          from: msg.fromAddress,
          subject: msg.subject,
          receivedDateTime: msg.receivedDateTime,
        });
      }
      ok++;
    } catch (err) {
      log.error("smoke: failed to read mailbox", {
        mailbox,
        error: (err as Error).message,
      });
    }
  }
  log.info("smoke: done", { ok, total: config.watchedMailboxes.length });
  if (ok < config.watchedMailboxes.length) process.exit(1);
}

main().catch((err) => {
  log.error("smoke: fatal", { error: (err as Error).message });
  process.exit(1);
});
