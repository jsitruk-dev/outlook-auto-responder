import type { IncomingMessage } from "./types.js";
import { config } from "./config.js";

/**
 * Deterministic canned responses. A template match is high-trust: it's a known
 * situation with a pre-approved reply, so it auto-sends (confidence 1). Add/edit
 * rules here rather than widening what the AI is allowed to say.
 *
 * Rules are evaluated top to bottom; first match wins.
 */
export interface Template {
  id: string;
  /** Return true if this template applies to the message. */
  match: (msg: IncomingMessage) => boolean;
  /** Build the reply HTML body (signature is appended by the caller). */
  render: (msg: IncomingMessage) => string;
}

const hay = (msg: IncomingMessage): string =>
  `${msg.subject}\n${msg.bodyText}`.toLowerCase();

const anyOf =
  (...needles: string[]) =>
  (msg: IncomingMessage): boolean => {
    const h = hay(msg);
    return needles.some((n) => h.includes(n));
  };

export const templates: Template[] = [
  {
    id: "acknowledge-receipt",
    // Very generic "we got it" ack for common intake phrases.
    match: anyOf(
      "received my order",
      "order confirmation",
      "did you get my",
      "just checking you received",
    ),
    render: (msg) =>
      `<p>Hi ${escapeHtml(firstName(msg.fromName))},</p>` +
      `<p>Thanks for your message — we've received it and someone will follow up shortly.</p>`,
  },
  {
    id: "hours-and-contact",
    match: anyOf("business hours", "opening hours", "what are your hours", "when are you open"),
    render: (msg) =>
      `<p>Hi ${escapeHtml(firstName(msg.fromName))},</p>` +
      `<p>Our team is available Monday–Friday, 9am–5pm. We'll get back to you within one business day.</p>`,
  },
];

/** Find the first matching template, if any. */
export function matchTemplate(msg: IncomingMessage): Template | null {
  return templates.find((t) => t.match(msg)) ?? null;
}

/** Render a template body plus the configured signature. */
export function renderTemplate(t: Template, msg: IncomingMessage): string {
  return `${t.render(msg)}${config.safety.replySignature}`;
}

function firstName(name: string): string {
  const n = (name || "").trim().split(/\s+/)[0] ?? "";
  return n || "there";
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}
