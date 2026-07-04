import { graph } from "./client.js";
import type { IncomingMessage, ReplyPlan } from "../types.js";
import { log } from "../logger.js";

/**
 * Turns a ReplyPlan into an actual Outlook action via Graph:
 *
 *   auto_send → createReply draft → set HTML body → send
 *   draft     → createReply draft → set HTML body → leave in Drafts for a human
 *   skip      → no-op
 *
 * createReply produces a reply draft that already has the correct recipients,
 * subject ("RE: ..."), and threading headers, so we only patch the body.
 * See https://learn.microsoft.com/en-us/graph/api/message-createreply
 */

interface CreatedReply {
  id: string;
}

async function createReplyDraft(
  mailbox: string,
  messageId: string,
): Promise<CreatedReply> {
  const draft: CreatedReply = await graph
    .api(`/users/${encodeURIComponent(mailbox)}/messages/${messageId}/createReply`)
    .post({});
  return draft;
}

async function setBody(
  mailbox: string,
  draftId: string,
  html: string,
): Promise<void> {
  await graph
    .api(`/users/${encodeURIComponent(mailbox)}/messages/${draftId}`)
    .patch({ body: { contentType: "HTML", content: html } });
}

async function send(mailbox: string, draftId: string): Promise<void> {
  await graph
    .api(`/users/${encodeURIComponent(mailbox)}/messages/${draftId}/send`)
    .post({});
}

export interface ReplyOutcome {
  /** Graph id of the created reply message, if one was created. */
  replyMessageId?: string;
}

/**
 * Execute a plan. Returns the created reply's id (for the audit log). For
 * "skip" this is a no-op. Throws on Graph errors so the caller can audit the
 * failure rather than silently dropping it.
 */
export async function executePlan(
  msg: IncomingMessage,
  plan: ReplyPlan,
): Promise<ReplyOutcome> {
  if (plan.decision === "skip") return {};

  const draft = await createReplyDraft(msg.mailbox, msg.id);
  await setBody(msg.mailbox, draft.id, plan.replyHtml);

  if (plan.decision === "auto_send") {
    await send(msg.mailbox, draft.id);
    log.info("reply sent", {
      mailbox: msg.mailbox,
      to: msg.fromAddress,
      replyMessageId: draft.id,
      source: plan.source,
      confidence: plan.confidence,
    });
  } else {
    log.info("reply saved as draft for review", {
      mailbox: msg.mailbox,
      to: msg.fromAddress,
      replyMessageId: draft.id,
      source: plan.source,
      confidence: plan.confidence,
    });
  }

  return { replyMessageId: draft.id };
}
