import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import * as z from "zod/v4";
import { config } from "../config.js";
import type { IncomingMessage, ReplyPlan } from "../types.js";
import { matchTemplate, renderTemplate } from "../templates.js";
import { log } from "../logger.js";

/**
 * Turns an incoming message into a ReplyPlan.
 *
 *  1. Template match  → deterministic reply, auto_send (confidence 1).
 *  2. Otherwise ask Claude for a reply + a confidence score.
 *       confidence >= threshold → auto_send
 *       confidence <  threshold → draft (held for a human)
 *       model chooses to skip    → skip
 *
 * The send-vs-draft split is decided here, not by the model, so the safety
 * threshold is enforced in code.
 */

const client = new Anthropic({ apiKey: config.anthropic.apiKey });

const ModelReply = z.object({
  action: z
    .enum(["reply", "skip"])
    .describe("Whether to reply at all. Use 'skip' if unsure or if a human must handle it."),
  reply_html: z
    .string()
    .describe("The reply body as simple, safe HTML. Empty string when action is 'skip'."),
  confidence: z
    .number()
    .min(0)
    .max(1)
    .describe("0-1 confidence that this reply is correct and safe to send with no human review."),
  reason: z
    .string()
    .describe("One short sentence explaining the decision, for the audit log."),
});

const SYSTEM_PROMPT = [
  "You draft replies to inbound business email on behalf of a company team.",
  "You are careful and conservative: these replies may be sent automatically with no human review.",
  "",
  "Hard rules — if any apply, set action to 'skip':",
  "- Do NOT make commitments, promises, guarantees, or agree to deadlines.",
  "- Do NOT quote prices, discounts, refunds, or contractual terms.",
  "- Do NOT share credentials, links to internal systems, or personal data.",
  "- Do NOT handle legal, financial, medical, HR, or complaint/escalation matters.",
  "- If the request is ambiguous, sensitive, or needs a human, skip.",
  "",
  "When you do reply:",
  "- Be brief, warm, and professional. Answer only what was asked.",
  "- Use simple HTML: <p>, <br/>, <ul>/<li> only. No styles, scripts, images, or links unless quoting the sender.",
  "- Do NOT invent facts. If you don't know something, say the team will follow up.",
  "- Set confidence honestly: high only when the reply is plainly correct and safe.",
  "A signature is appended automatically — do not add one.",
].join("\n");

function userPrompt(msg: IncomingMessage): string {
  return [
    `From: ${msg.fromName} <${msg.fromAddress}>`,
    `To (our mailbox): ${msg.mailbox}`,
    `Subject: ${msg.subject}`,
    "",
    "Body:",
    msg.bodyText.slice(0, 6000),
  ].join("\n");
}

export async function generateReply(msg: IncomingMessage): Promise<ReplyPlan> {
  // 1. Template fast path.
  const template = matchTemplate(msg);
  if (template) {
    return {
      decision: "auto_send",
      source: "template",
      replyHtml: renderTemplate(template, msg),
      confidence: 1,
      reason: `template:${template.id}`,
    };
  }

  // 2. Ask Claude.
  let parsed: z.infer<typeof ModelReply> | null = null;
  try {
    const response = await client.messages.parse({
      model: config.anthropic.model,
      max_tokens: 2048,
      thinking: { type: "adaptive" },
      output_config: {
        effort: "high",
        format: zodOutputFormat(ModelReply),
      },
      system: SYSTEM_PROMPT,
      messages: [{ role: "user", content: userPrompt(msg) }],
    });
    parsed = response.parsed_output;
  } catch (err) {
    log.error("reply generation failed", {
      messageId: msg.id,
      error: (err as Error).message,
    });
    // Fail safe: never send on error.
    return {
      decision: "skip",
      source: "ai",
      replyHtml: "",
      confidence: 0,
      reason: "generation_error",
    };
  }

  if (!parsed || parsed.action === "skip" || !parsed.reply_html.trim()) {
    return {
      decision: "skip",
      source: "ai",
      replyHtml: "",
      confidence: parsed?.confidence ?? 0,
      reason: parsed?.reason ?? "model_skip",
    };
  }

  const decision =
    parsed.confidence >= config.safety.confidenceThreshold ? "auto_send" : "draft";

  return {
    decision,
    source: "ai",
    replyHtml: `${parsed.reply_html}${config.safety.replySignature}`,
    confidence: parsed.confidence,
    reason: parsed.reason,
  };
}
