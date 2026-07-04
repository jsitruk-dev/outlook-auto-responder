import express, { type Request, type Response } from "express";
import { config } from "./config.js";
import { log } from "./logger.js";
import { alreadyProcessed } from "./dedupe.js";
import { processMessage } from "./pipeline.js";
import { loadAudit, recentRecords } from "./audit.js";
import { mailboxForSubscription } from "./graph/subscriptions.js";
import { startRenewalJob, currentSubscriptions } from "./jobs/renew.js";

const app = express();
app.use(express.json({ limit: "1mb" }));

/** Graph change-notification payload (one entry per changed resource). */
interface GraphNotification {
  subscriptionId: string;
  clientState?: string;
  changeType: string;
  resource: string;
  resourceData?: { id?: string };
}

/**
 * POST /notifications — the single Graph webhook endpoint. Two jobs:
 *
 *  1. Validation handshake: when Graph creates/renews a subscription it POSTs
 *     with ?validationToken=... and expects a 200 text/plain echo within 10s.
 *  2. Change notifications: acknowledge fast (Graph retries on slow/failed
 *     acks), then process each message asynchronously.
 */
app.post("/notifications", (req: Request, res: Response) => {
  // 1. Validation handshake.
  const validationToken = req.query.validationToken;
  if (typeof validationToken === "string") {
    res.set("Content-Type", "text/plain").status(200).send(validationToken);
    return;
  }

  // 2. Acknowledge immediately; process out of band.
  res.sendStatus(202);

  const notifications: GraphNotification[] = req.body?.value ?? [];
  for (const n of notifications) {
    // Reject spoofed calls: clientState must match our secret.
    if (n.clientState !== config.clientStateSecret) {
      log.warn("dropping notification with bad clientState", {
        subscriptionId: n.subscriptionId,
      });
      continue;
    }

    const messageId = n.resourceData?.id;
    if (!messageId) {
      log.warn("notification missing resource id", {
        subscriptionId: n.subscriptionId,
      });
      continue;
    }

    // Dedupe (Graph can deliver duplicates).
    if (alreadyProcessed(`${n.subscriptionId}:${messageId}`)) continue;

    const mailbox = mailboxForSubscription(n.subscriptionId);
    if (!mailbox) {
      // Can't safely resolve which watched mailbox this belongs to — skip
      // rather than act with a mismatched identity.
      log.warn("notification for unknown subscription; skipping", {
        subscriptionId: n.subscriptionId,
      });
      continue;
    }

    // Fire and forget — errors are handled + audited inside the pipeline.
    void processMessage(mailbox, messageId);
  }
});

app.get("/health", (_req: Request, res: Response) => {
  res.json({
    ok: true,
    killSwitch: config.safety.killSwitch,
    draftOnly: config.safety.draftOnly,
  });
});

app.get("/status", async (_req: Request, res: Response) => {
  try {
    const subs = await currentSubscriptions();
    res.json({
      killSwitch: config.safety.killSwitch,
      draftOnly: config.safety.draftOnly,
      watchedMailboxes: config.watchedMailboxes,
      confidenceThreshold: config.safety.confidenceThreshold,
      subscriptions: subs.map((s) => ({
        id: s.id,
        resource: s.resource,
        expires: s.expirationDateTime,
      })),
      recentActivity: recentRecords(25),
    });
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

async function main(): Promise<void> {
  await loadAudit();

  app.listen(config.port, () => {
    log.info("server listening", {
      port: config.port,
      notificationUrl: config.notificationUrl,
      killSwitch: config.safety.killSwitch,
      mailboxes: config.watchedMailboxes,
    });
  });

  // Create/renew subscriptions and keep them alive. Do this after the server is
  // listening so Graph's validation handshake can reach us.
  await startRenewalJob();
}

main().catch((err) => {
  log.error("fatal startup error", { error: (err as Error).message });
  process.exit(1);
});
