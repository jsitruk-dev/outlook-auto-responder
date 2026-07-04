import { appendFile, readFile, mkdir } from "node:fs/promises";
import { existsSync } from "node:fs";
import { dirname } from "node:path";
import type { AuditRecord } from "./types.js";
import { log } from "./logger.js";

/**
 * Append-only audit log (JSONL). Non-negotiable for an auto-send system: every
 * message the pipeline touches produces exactly one record of what was decided
 * and what action was taken. Swap the file sink for a DB later without changing
 * callers.
 */

const AUDIT_PATH = "data/audit.jsonl";

async function ensureDir(path: string): Promise<void> {
  const dir = dirname(path);
  if (!existsSync(dir)) await mkdir(dir, { recursive: true });
}

/** Also used by guardrails to count prior replies per sender / per thread. */
const memory: AuditRecord[] = [];

export async function loadAudit(): Promise<void> {
  try {
    if (!existsSync(AUDIT_PATH)) return;
    const raw = await readFile(AUDIT_PATH, "utf8");
    for (const line of raw.split("\n")) {
      const t = line.trim();
      if (!t) continue;
      try {
        memory.push(JSON.parse(t) as AuditRecord);
      } catch {
        // Skip a corrupt line rather than failing startup.
      }
    }
    log.info("audit loaded", { records: memory.length });
  } catch (err) {
    log.error("audit load failed", { error: (err as Error).message });
  }
}

export async function record(entry: AuditRecord): Promise<void> {
  memory.push(entry);
  try {
    await ensureDir(AUDIT_PATH);
    await appendFile(AUDIT_PATH, JSON.stringify(entry) + "\n", "utf8");
  } catch (err) {
    log.error("audit append failed", {
      error: (err as Error).message,
      messageId: entry.messageId,
    });
  }
}

/** Count replies actually sent/drafted to a sender within the last `hours`. */
export function countRepliesToSender(fromAddress: string, hours: number): number {
  const cutoff = Date.now() - hours * 3_600_000;
  const addr = fromAddress.toLowerCase();
  return memory.filter(
    (r) =>
      r.fromAddress === addr &&
      r.decision !== "skip" &&
      Date.parse(r.ts) >= cutoff,
  ).length;
}

/** Count replies actually sent/drafted within a conversation thread. */
export function countRepliesInThread(conversationId: string): number {
  if (!conversationId) return 0;
  return memory.filter(
    (r) => r.conversationId === conversationId && r.decision !== "skip",
  ).length;
}

/** Most recent N records, newest first — used by /status. */
export function recentRecords(n: number): AuditRecord[] {
  return memory.slice(-n).reverse();
}
