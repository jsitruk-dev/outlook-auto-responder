import { config } from "../config.js";
import { graph } from "./client.js";
import { log } from "../logger.js";

/**
 * Graph change-notification subscriptions. One per watched mailbox on the
 * inbox's "created" messages, delivered to our public /notifications endpoint.
 *
 * Mail subscriptions max out around 3 days (4230 minutes). We request a shorter
 * window and let the renewal job (jobs/renew.ts) extend them before expiry.
 */

// Just under the Graph maximum for message resources, leaving headroom.
const SUBSCRIPTION_MINUTES = 4000;

export interface GraphSubscription {
  id: string;
  resource: string;
  changeType: string;
  notificationUrl: string;
  expirationDateTime: string;
  clientState?: string;
}

const resourceFor = (mailbox: string): string =>
  `/users/${mailbox}/mailFolders('inbox')/messages`;

/**
 * subscriptionId → the mailbox (UPN) we configured it for. A notification only
 * carries the subscriptionId and a userId GUID in its resource path; we need the
 * configured UPN so guardrails compare against the right identity. Populated
 * whenever we create/renew/list subscriptions.
 */
const subToMailbox = new Map<string, string>();

function remember(sub: GraphSubscription): void {
  const m = /\/users\/([^/]+)\/mailfolders/i.exec(sub.resource);
  if (m?.[1]) subToMailbox.set(sub.id, decodeURIComponent(m[1]));
}

/** Resolve the configured mailbox UPN for a notification's subscriptionId. */
export function mailboxForSubscription(subscriptionId: string): string | undefined {
  return subToMailbox.get(subscriptionId);
}

function expiration(minutes: number): string {
  return new Date(Date.now() + minutes * 60_000).toISOString();
}

/** Create a subscription for one mailbox. Returns the created subscription. */
export async function createSubscription(
  mailbox: string,
): Promise<GraphSubscription> {
  const body = {
    changeType: "created",
    notificationUrl: config.notificationUrl,
    resource: resourceFor(mailbox),
    expirationDateTime: expiration(SUBSCRIPTION_MINUTES),
    clientState: config.clientStateSecret,
  };
  const sub: GraphSubscription = await graph.api("/subscriptions").post(body);
  remember(sub);
  log.info("subscription created", {
    mailbox,
    id: sub.id,
    expires: sub.expirationDateTime,
  });
  return sub;
}

/** Renew (extend) an existing subscription by id. */
export async function renewSubscription(id: string): Promise<GraphSubscription> {
  const sub: GraphSubscription = await graph.api(`/subscriptions/${id}`).patch({
    expirationDateTime: expiration(SUBSCRIPTION_MINUTES),
  });
  remember(sub);
  log.info("subscription renewed", { id, expires: sub.expirationDateTime });
  return sub;
}

/** List all subscriptions owned by this app registration. */
export async function listSubscriptions(): Promise<GraphSubscription[]> {
  const res = await graph.api("/subscriptions").get();
  const subs = (res?.value ?? []) as GraphSubscription[];
  for (const s of subs) remember(s);
  return subs;
}

/** Delete a subscription by id. */
export async function deleteSubscription(id: string): Promise<void> {
  await graph.api(`/subscriptions/${id}`).delete();
  log.info("subscription deleted", { id });
}

/**
 * Ensure exactly one live subscription per watched mailbox pointing at our
 * current notificationUrl. Reuses/renews matching ones, creates missing ones,
 * and removes stale ones that point at a different URL (e.g. an old dev tunnel).
 */
export async function ensureSubscriptions(): Promise<GraphSubscription[]> {
  const existing = await listSubscriptions();
  const ours = existing.filter(
    (s) => s.notificationUrl === config.notificationUrl,
  );
  const byResource = new Map(ours.map((s) => [s.resource, s]));

  const result: GraphSubscription[] = [];
  for (const mailbox of config.watchedMailboxes) {
    const resource = resourceFor(mailbox);
    const match = byResource.get(resource);
    if (match) {
      result.push(await renewSubscription(match.id));
      byResource.delete(resource);
    } else {
      result.push(await createSubscription(mailbox));
    }
  }

  // Anything left in `ours` targets our URL but a mailbox we no longer watch.
  for (const stale of byResource.values()) {
    log.warn("removing stale subscription for unwatched resource", {
      id: stale.id,
      resource: stale.resource,
    });
    await deleteSubscription(stale.id);
  }

  return result;
}
