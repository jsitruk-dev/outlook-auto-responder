/** Shared domain types for the pipeline. */

/** A normalized view of an incoming message, built from the Graph message resource. */
export interface IncomingMessage {
  /** Graph message id. */
  id: string;
  /** Mailbox (UPN/objectId) this message belongs to — the one being watched. */
  mailbox: string;
  /** Graph conversationId — used for the per-thread reply cap. */
  conversationId: string;
  subject: string;
  /** Sender email address, lowercased. */
  fromAddress: string;
  fromName: string;
  /** All recipient addresses on the To line, lowercased. */
  toAddresses: string[];
  ccAddresses: string[];
  /** Plain-text body preview / content for classification and the model. */
  bodyText: string;
  /** Selected internet message headers, keyed lowercase. */
  headers: Record<string, string>;
  receivedDateTime: string;
}

/** What the pipeline decided to do with a message. */
export type Decision = "auto_send" | "draft" | "skip";

/** Where the decision came from — useful in the audit log. */
export type Source = "template" | "ai" | "guardrail";

export interface ReplyPlan {
  decision: Decision;
  source: Source;
  /** HTML body of the reply (empty when decision === "skip"). */
  replyHtml: string;
  /** 0-1 model/heuristic confidence. Templates are treated as 1. */
  confidence: number;
  /** Human-readable reason (guardrail name, template id, or model rationale). */
  reason: string;
}

/** One line in the append-only audit log. */
export interface AuditRecord {
  ts: string;
  mailbox: string;
  messageId: string;
  conversationId: string;
  fromAddress: string;
  subject: string;
  decision: Decision;
  source: Source;
  confidence: number;
  reason: string;
  /** Graph id of the reply we created/sent, if any. */
  replyMessageId?: string;
}
