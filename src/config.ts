import "dotenv/config";
import { z } from "zod";

/**
 * Central, validated configuration. Import `config` anywhere; it throws at
 * startup if anything required is missing or malformed, so the service never
 * boots half-configured.
 */

const csv = (raw: string | undefined): string[] =>
  (raw ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter((s) => s.length > 0);

const boolish = z
  .string()
  .optional()
  .transform((v) => {
    const s = (v ?? "").trim().toLowerCase();
    return s === "on" || s === "true" || s === "1" || s === "yes";
  });

const EnvSchema = z.object({
  TENANT_ID: z.string().min(1, "TENANT_ID is required"),
  CLIENT_ID: z.string().min(1, "CLIENT_ID is required"),
  CLIENT_SECRET: z.string().min(1, "CLIENT_SECRET is required"),

  WATCHED_MAILBOXES: z.string().min(1, "WATCHED_MAILBOXES is required"),
  PUBLIC_BASE_URL: z
    .string()
    .url("PUBLIC_BASE_URL must be a valid https URL")
    .refine((u) => u.startsWith("https://"), "PUBLIC_BASE_URL must be https"),
  CLIENT_STATE_SECRET: z
    .string()
    .min(8, "CLIENT_STATE_SECRET must be at least 8 chars"),

  ANTHROPIC_API_KEY: z.string().min(1, "ANTHROPIC_API_KEY is required"),
  ANTHROPIC_MODEL: z.string().default("claude-opus-4-8"),

  KILL_SWITCH: boolish,
  // Defaults to TRUE (safe): everything becomes a draft, nothing auto-sends.
  // Set DRAFT_ONLY=off only once you trust the replies.
  DRAFT_ONLY: z
    .string()
    .optional()
    .transform((v) => {
      const s = (v ?? "").trim().toLowerCase();
      if (s === "") return true; // unset → safest default
      return !(s === "off" || s === "false" || s === "0" || s === "no");
    }),
  ALLOWLIST: z.string().optional(),
  CONFIDENCE_THRESHOLD: z.coerce.number().min(0).max(1).default(0.85),
  MAX_REPLIES_PER_SENDER_PER_DAY: z.coerce.number().int().min(0).default(3),
  MAX_REPLIES_PER_THREAD: z.coerce.number().int().min(0).default(1),
  REPLY_SIGNATURE: z.string().default("<p>Best regards,<br/>The Team</p>"),

  PORT: z.coerce.number().int().positive().default(3000),
});

const parsed = EnvSchema.safeParse(process.env);
if (!parsed.success) {
  const issues = parsed.error.issues
    .map((i) => `  - ${i.path.join(".") || "(root)"}: ${i.message}`)
    .join("\n");
  console.error(`Invalid configuration:\n${issues}`);
  process.exit(1);
}

const env = parsed.data;

export const config = {
  graph: {
    tenantId: env.TENANT_ID,
    clientId: env.CLIENT_ID,
    clientSecret: env.CLIENT_SECRET,
  },
  watchedMailboxes: csv(env.WATCHED_MAILBOXES),
  publicBaseUrl: env.PUBLIC_BASE_URL.replace(/\/$/, ""),
  notificationUrl: `${env.PUBLIC_BASE_URL.replace(/\/$/, "")}/notifications`,
  clientStateSecret: env.CLIENT_STATE_SECRET,

  anthropic: {
    apiKey: env.ANTHROPIC_API_KEY,
    model: env.ANTHROPIC_MODEL,
  },

  safety: {
    killSwitch: env.KILL_SWITCH,
    draftOnly: env.DRAFT_ONLY,
    allowlist: csv(env.ALLOWLIST).map((s) => s.toLowerCase()),
    confidenceThreshold: env.CONFIDENCE_THRESHOLD,
    maxRepliesPerSenderPerDay: env.MAX_REPLIES_PER_SENDER_PER_DAY,
    maxRepliesPerThread: env.MAX_REPLIES_PER_THREAD,
    replySignature: env.REPLY_SIGNATURE,
  },

  port: env.PORT,
} as const;

export type Config = typeof config;
