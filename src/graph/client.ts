import "isomorphic-fetch";
import { ClientSecretCredential } from "@azure/identity";
import { Client } from "@microsoft/microsoft-graph-client";
import { TokenCredentialAuthenticationProvider } from "@microsoft/microsoft-graph-client/authProviders/azureTokenCredentials/index.js";
import { config } from "../config.js";
import type { IncomingMessage } from "../types.js";

/**
 * App-only (client-credentials) Microsoft Graph client. There is no signed-in
 * user — the app authenticates as itself and acts on the mailboxes an Entra
 * admin has scoped it to via RBAC-for-Applications.
 */
const credential = new ClientSecretCredential(
  config.graph.tenantId,
  config.graph.clientId,
  config.graph.clientSecret,
);

const authProvider = new TokenCredentialAuthenticationProvider(credential, {
  scopes: ["https://graph.microsoft.com/.default"],
});

export const graph: Client = Client.initWithMiddleware({ authProvider });

/** Fields we request when reading a message. */
const MESSAGE_SELECT =
  "id,conversationId,subject,from,toRecipients,ccRecipients,bodyPreview,body,receivedDateTime,internetMessageHeaders";

interface GraphRecipient {
  emailAddress?: { address?: string; name?: string };
}
interface GraphMessage {
  id: string;
  conversationId?: string;
  subject?: string;
  from?: GraphRecipient;
  toRecipients?: GraphRecipient[];
  ccRecipients?: GraphRecipient[];
  bodyPreview?: string;
  body?: { contentType?: string; content?: string };
  receivedDateTime?: string;
  internetMessageHeaders?: { name: string; value: string }[];
}

const addr = (r: GraphRecipient | undefined): string =>
  (r?.emailAddress?.address ?? "").toLowerCase();

/** Strip HTML to a rough plain-text body for classification / the model. */
function toPlainText(body: GraphMessage["body"], preview: string | undefined): string {
  const content = body?.content ?? "";
  if ((body?.contentType ?? "").toLowerCase() === "html" && content) {
    return content
      .replace(/<style[\s\S]*?<\/style>/gi, " ")
      .replace(/<script[\s\S]*?<\/script>/gi, " ")
      .replace(/<[^>]+>/g, " ")
      .replace(/&nbsp;/gi, " ")
      .replace(/\s+/g, " ")
      .trim();
  }
  return (content || preview || "").trim();
}

/** Fetch and normalize a single message from a specific mailbox. */
export async function getMessage(
  mailbox: string,
  messageId: string,
): Promise<IncomingMessage> {
  const m: GraphMessage = await graph
    .api(`/users/${encodeURIComponent(mailbox)}/messages/${messageId}`)
    .select(MESSAGE_SELECT)
    .get();

  const headers: Record<string, string> = {};
  for (const h of m.internetMessageHeaders ?? []) {
    headers[h.name.toLowerCase()] = h.value;
  }

  return {
    id: m.id,
    mailbox,
    conversationId: m.conversationId ?? "",
    subject: m.subject ?? "",
    fromAddress: addr(m.from),
    fromName: m.from?.emailAddress?.name ?? "",
    toAddresses: (m.toRecipients ?? []).map(addr).filter(Boolean),
    ccAddresses: (m.ccRecipients ?? []).map(addr).filter(Boolean),
    bodyText: toPlainText(m.body, m.bodyPreview),
    headers,
    receivedDateTime: m.receivedDateTime ?? "",
  };
}

/** Read the most recent message in a mailbox's inbox — used by the smoke test. */
export async function getLatestInboxMessage(
  mailbox: string,
): Promise<IncomingMessage | null> {
  const res = await graph
    .api(`/users/${encodeURIComponent(mailbox)}/mailFolders/inbox/messages`)
    .select(MESSAGE_SELECT)
    .top(1)
    .orderby("receivedDateTime DESC")
    .get();

  const first = (res?.value ?? [])[0] as GraphMessage | undefined;
  if (!first) return null;

  const headers: Record<string, string> = {};
  for (const h of first.internetMessageHeaders ?? []) {
    headers[h.name.toLowerCase()] = h.value;
  }
  return {
    id: first.id,
    mailbox,
    conversationId: first.conversationId ?? "",
    subject: first.subject ?? "",
    fromAddress: addr(first.from),
    fromName: first.from?.emailAddress?.name ?? "",
    toAddresses: (first.toRecipients ?? []).map(addr).filter(Boolean),
    ccAddresses: (first.ccRecipients ?? []).map(addr).filter(Boolean),
    bodyText: toPlainText(first.body, first.bodyPreview),
    headers,
    receivedDateTime: first.receivedDateTime ?? "",
  };
}
