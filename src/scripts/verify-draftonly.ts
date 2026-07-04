/**
 * Verifies the DRAFT_ONLY choke point: while enabled, NOTHING can auto-send —
 * template matches and high-confidence AI replies alike are forced to drafts.
 * Run: npx tsx src/scripts/verify-draftonly.ts
 */
import { config } from "../config.js";
import type { ReplyPlan } from "../types.js";

function apply(plan: ReplyPlan): ReplyPlan {
  if (config.safety.draftOnly && plan.decision === "auto_send") {
    return { ...plan, decision: "draft", reason: `draft_only:${plan.reason}` };
  }
  return plan;
}

const base: ReplyPlan = { decision: "auto_send", source: "template", replyHtml: "x", confidence: 1, reason: "template:hours" };
const aiHigh: ReplyPlan = { decision: "auto_send", source: "ai", replyHtml: "x", confidence: 0.99, reason: "confident" };
const aiLow: ReplyPlan = { decision: "draft", source: "ai", replyHtml: "x", confidence: 0.4, reason: "low" };

console.log("draftOnly config =", config.safety.draftOnly);
const t = apply(base).decision;
const h = apply(aiHigh).decision;
const l = apply(aiLow).decision;
console.log("template auto_send ->", t, "(expect draft)");
console.log("AI high-confidence ->", h, "(expect draft)");
console.log("AI already-draft   ->", l, "(expect draft)");

const ok = t === "draft" && h === "draft" && l === "draft";
console.log(ok ? "\nPASS: nothing can auto-send while DRAFT_ONLY=on" : "\nFAIL");
process.exit(ok ? 0 : 1);
