/**
 * Offline verification of the safety-critical logic that does NOT need network
 * access: guardrails and template matching. Run with:  npx tsx src/scripts/verify-offline.ts
 *
 * Exits non-zero if any expectation fails.
 */
import { evaluateGuards } from "../guardrails.js";
import { matchTemplate } from "../templates.js";
import type { IncomingMessage } from "../types.js";

const MAILBOX = "support@yourcompany.com";

function msg(overrides: Partial<IncomingMessage>): IncomingMessage {
  return {
    id: "m1",
    mailbox: MAILBOX,
    conversationId: "c-" + Math.random().toString(36).slice(2),
    subject: "Hello",
    fromAddress: "jane@partner.example.com",
    fromName: "Jane Doe",
    toAddresses: [MAILBOX],
    ccAddresses: [],
    bodyText: "Just a normal question.",
    headers: {},
    receivedDateTime: new Date().toISOString(),
    ...overrides,
  };
}

let failures = 0;
function check(name: string, cond: boolean): void {
  const ok = cond;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}`);
  if (!ok) failures++;
}

// ── Guardrails ────────────────────────────────────────────────────────────────
check(
  "allowlisted direct message passes",
  evaluateGuards(msg({})).ok === true,
);

check(
  "non-allowlisted sender is blocked",
  evaluateGuards(msg({ fromAddress: "stranger@random.com" })).reason ===
    "not_allowlisted",
);

check(
  "cc-only (not a direct recipient) is blocked",
  evaluateGuards(msg({ toAddresses: ["someone-else@x.com"], ccAddresses: [MAILBOX] }))
    .reason === "not_direct_recipient",
);

check(
  "auto-submitted header triggers loop guard",
  evaluateGuards(msg({ headers: { "auto-submitted": "auto-replied" } })).reason ===
    "loop_automated_sender",
);

check(
  "no-reply sender triggers loop guard",
  evaluateGuards(msg({ fromAddress: "no-reply@partner.example.com" })).reason ===
    "loop_automated_sender",
);

check(
  "message from our own mailbox is blocked",
  evaluateGuards(msg({ fromAddress: MAILBOX })).reason === "loop_from_self",
);

// ── Templates ────────────────────────────────────────────────────────────────
const hoursMsg = msg({ subject: "What are your business hours?" });
const t = matchTemplate(hoursMsg);
check("business-hours template matches", t?.id === "hours-and-contact");
check("unrelated message matches no template", matchTemplate(msg({})) === null);

console.log(failures === 0 ? "\nALL PASS" : `\n${failures} FAILURE(S)`);
process.exit(failures === 0 ? 0 : 1);
