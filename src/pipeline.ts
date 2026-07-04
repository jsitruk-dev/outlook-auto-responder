import { config } from "./config.js";
import { getMessage } from "./graph/client.js";
import { evaluateGuards } from "./guardrails.js";
import { generateReply } from "./reply/generate.js";
import { executePlan } from "./graph/reply.js";
import { record } from "./audit.js";
import type { AuditRecord, ReplyPlan } from "./types.js";
import { log } from "./logger.js";

/**
 * The full per-message pipeline. Called asynchronously after a notification is
 * acknowledged. Every path ends in exactly one audit record — including guardrail
 * skips and errors — so nothing the service touches is invisible.
 */
export async function processMessage(
  mailbox: string,
  messageId: string,
): Promise<void> {
  let auditBase: Omit<AuditRecord, "decision" | "source" | "confidence" | "reason"> | null =
    null;

  try {
    const msg = await getMessage(mailbox, messageId);
    auditBase = {
      ts: new Date().toISOString(),
      mailbox,
      messageId,
      conversationId: msg.conversationId,
      fromAddress: msg.fromAddress,
      subject: msg.subject,
    };

    // 1. Guardrails — first failure short-circuits to a "skip" audit record.
    const guard = evaluateGuards(msg);
    if (!guard.ok) {
      await record({
        ...auditBase,
        decision: "skip",
        source: "guardrail",
        confidence: 0,
        reason: guard.reason,
      });
      log.info("message skipped by guardrail", {
        messageId,
        mailbox,
        reason: guard.reason,
      });
      return;
    }

    // 2. Decide + generate.
    let plan: ReplyPlan = await generateReply(msg);

    // Global "drafts only" override: never auto-send while enabled. This is a
    // single hard choke point that catches both AI replies and templates.
    if (config.safety.draftOnly && plan.decision === "auto_send") {
      plan = { ...plan, decision: "draft", reason: `draft_only:${plan.reason}` };
    }

    // 3. Act (send / draft / nothing).
    const outcome = await executePlan(msg, plan);

    // 4. Audit.
    await record({
      ...auditBase,
      decision: plan.decision,
      source: plan.source,
      confidence: plan.confidence,
      reason: plan.reason,
      ...(outcome.replyMessageId ? { replyMessageId: outcome.replyMessageId } : {}),
    });
  } catch (err) {
    log.error("pipeline error", {
      mailbox,
      messageId,
      error: (err as Error).message,
    });
    // Record the failure so an operator can see it. Fail safe: never sent.
    await record({
      ts: new Date().toISOString(),
      mailbox,
      messageId,
      conversationId: auditBase?.conversationId ?? "",
      fromAddress: auditBase?.fromAddress ?? "",
      subject: auditBase?.subject ?? "",
      decision: "skip",
      source: "guardrail",
      confidence: 0,
      reason: `error:${(err as Error).message}`,
    });
  }
}
