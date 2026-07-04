import { config } from "./config.js";
import type { IncomingMessage } from "./types.js";
import { countRepliesToSender, countRepliesInThread } from "./audit.js";

/**
 * Safety gate. Every incoming message runs through these checks *in order*
 * before any reply is generated. The first failing check stops the pipeline and
 * the message is skipped (and audited). Auto-send is only as safe as this layer.
 */

export interface GuardResult {
  ok: boolean;
  /** Guardrail that blocked, or "passed". */
  reason: string;
}

const PASS: GuardResult = { ok: true, reason: "passed" };
const block = (reason: string): GuardResult => ({ ok: false, reason });

/** Sender/domain allowlist match. Domain entries look like "@example.com". */
function isAllowlisted(fromAddress: string): boolean {
  const addr = fromAddress.toLowerCase();
  if (!addr) return false;
  const domain = addr.slice(addr.indexOf("@")); // includes the "@"
  return config.safety.allowlist.some((entry) =>
    entry.startsWith("@") ? entry === domain : entry === addr,
  );
}

/**
 * Detect auto-generated / system mail we must never reply to, to avoid mail
 * loops. Covers RFC 3834 Auto-Submitted, Microsoft's suppression header, common
 * no-reply / daemon addresses, and precedence: bulk.
 */
function looksAutomated(msg: IncomingMessage): boolean {
  const h = msg.headers;
  const autoSubmitted = (h["auto-submitted"] ?? "").toLowerCase();
  if (autoSubmitted && autoSubmitted !== "no") return true;

  if ((h["x-auto-response-suppress"] ?? "").trim() !== "") return true;

  const precedence = (h["precedence"] ?? "").toLowerCase();
  if (["bulk", "list", "junk", "auto_reply"].includes(precedence)) return true;

  if (h["x-autoreply"] || h["x-autorespond"]) return true;
  // Microsoft OOF / automatic replies.
  if ((h["x-ms-exchange-inbox-rules-loop"] ?? "") !== "") return true;

  const from = msg.fromAddress;
  const local = from.slice(0, from.indexOf("@"));
  const badLocalParts = [
    "no-reply",
    "noreply",
    "donotreply",
    "do-not-reply",
    "mailer-daemon",
    "postmaster",
    "bounce",
    "bounces",
    "notifications",
  ];
  if (badLocalParts.some((p) => local.includes(p))) return true;

  return false;
}

/** Did this message actually come to us on the To line (not just cc/bcc)? */
function weAreDirectRecipient(msg: IncomingMessage): boolean {
  return msg.toAddresses.includes(msg.mailbox.toLowerCase());
}

/** Did we send this message ourselves (mailbox replying into its own thread)? */
function fromOurselves(msg: IncomingMessage): boolean {
  return (
    msg.fromAddress === msg.mailbox.toLowerCase() ||
    config.watchedMailboxes
      .map((m) => m.toLowerCase())
      .includes(msg.fromAddress)
  );
}

/**
 * Run all guardrails. Returns the first failure, or PASS.
 * Note: the kill switch is checked here so nothing downstream can bypass it.
 */
export function evaluateGuards(msg: IncomingMessage): GuardResult {
  if (config.safety.killSwitch) return block("kill_switch");

  if (fromOurselves(msg)) return block("loop_from_self");
  if (looksAutomated(msg)) return block("loop_automated_sender");
  if (!weAreDirectRecipient(msg)) return block("not_direct_recipient");

  if (!isAllowlisted(msg.fromAddress)) return block("not_allowlisted");

  if (
    config.safety.maxRepliesPerThread > 0 &&
    countRepliesInThread(msg.conversationId) >=
      config.safety.maxRepliesPerThread
  ) {
    return block("thread_reply_cap");
  }

  if (
    config.safety.maxRepliesPerSenderPerDay > 0 &&
    countRepliesToSender(msg.fromAddress, 24) >=
      config.safety.maxRepliesPerSenderPerDay
  ) {
    return block("sender_daily_cap");
  }

  return PASS;
}
