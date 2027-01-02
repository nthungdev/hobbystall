import {
  API_BASE,
  DEFAULT_ENTRY_PAY_CURRENCY,
  DEFAULT_MARKET_LIMITS,
  emailSchema,
  entryPayCurrencySchema,
  MAX_MARKET_LIMIT,
  type MarketLimits,
  marketLimitsSchema,
  parseMarketLimit,
} from "@hobbystall/shared";
import { z } from "zod";
import { loadEnvFiles } from "./lib/env-file";

export { findEnvFiles, loadEnvFiles, parseEnvContent } from "./lib/env-file";

/** Set in the built server (see tsup.config.ts), not under tsx or vitest. */
declare const __DEFAULT_NODE_ENV__: "production" | undefined;
const DEFAULT_NODE_ENV =
  typeof __DEFAULT_NODE_ENV__ === "string"
    ? __DEFAULT_NODE_ENV__
    : "development";

const flag = (fallback: boolean) =>
  z
    .enum(["true", "false", "1", "0"])
    .optional()
    .transform((v) => (v === undefined ? fallback : v === "true" || v === "1"));

const optionalString = z
  .string()
  .optional()
  .transform((v) => (v && v.trim() ? v.trim() : undefined));

const encryptionKey = optionalString.refine(
  (v) => v === undefined || Buffer.from(v, "base64").length === 32,
  "SETTINGS_ENCRYPTION_KEY must be 32 bytes, base64-encoded.",
);

/** Four percents separated by commas, or the built-in limits when empty. */
const marketLimits = (fallback: MarketLimits) =>
  optionalString.transform((text, ctx): MarketLimits => {
    if (text === undefined) return fallback;
    const parsed = marketLimitsSchema.safeParse(
      text.split(",").map(parseMarketLimit),
    );
    if (parsed.success) return parsed.data;
    ctx.addIssue({
      code: "custom",
      message: `Enter four rising percents from 0 to ${MAX_MARKET_LIMIT}, separated by commas, with at most one decimal each. For example: ${fallback.join(",")}`,
    });
    return z.NEVER;
  });

const timezone = z
  .string()
  .default("UTC")
  .refine((tz) => {
    try {
      new Intl.DateTimeFormat("en-CA", { timeZone: tz });
      return true;
    } catch {
      return false;
    }
  }, "APP_TIMEZONE must be an IANA time zone.");

const baseSchema = z.object({
  APP_NAME: optionalString.transform((v) => v ?? "HobbyStall"),
  ENTRY_PAY_DEFAULT_CURRENCY: entryPayCurrencySchema.default(
    DEFAULT_ENTRY_PAY_CURRENCY,
  ),
  MARKET_PERCENT_BUY_LIMITS: marketLimits(DEFAULT_MARKET_LIMITS.buy),
  MARKET_PERCENT_SELL_LIMITS: marketLimits(DEFAULT_MARKET_LIMITS.sell),
  NODE_ENV: z
    .enum(["development", "test", "production"])
    .default(DEFAULT_NODE_ENV),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  DATABASE_URL: z.string({
    error: "required. For example postgres://user:password@db:5432/name",
  }),
  APP_ORIGIN: z
    .url("must be a web address, for example https://shop.example.com")
    .transform((v) => new URL(v).origin)
    .optional(),
  TRUST_PROXY: flag(false),
  TRUST_PROXY_HOPS: z.coerce.number().int().min(1).max(10).default(1),
  SESSION_TTL_DAYS: z.coerce.number().int().min(1).max(365).default(30),
  SESSION_IDLE_DAYS: z.coerce.number().int().min(1).max(365).default(7),
  FIRST_ADMIN_EMAIL: optionalString.pipe(emailSchema.optional()),
  GOOGLE_CLIENT_ID: optionalString,
  GOOGLE_CLIENT_SECRET: optionalString,
  GOOGLE_REDIRECT_URI: optionalString.refine(
    (v) => v === undefined || URL.canParse(v),
    "GOOGLE_REDIRECT_URI must be a valid URL.",
  ),
  SETTINGS_ENCRYPTION_KEY: encryptionKey,
  POKEWALLET_API_KEY: optionalString,
  POKEWALLET_BASE_URL: z
    .url()
    .default(API_BASE)
    .transform((v) => v.replace(/\/+$/, "")),
  APP_TIMEZONE: timezone,
  LOG_LEVEL: z
    .enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"])
    .default("info"),
  STATIC_DIR: optionalString,
  BRANDING_DIR: optionalString,
  MIGRATIONS_DIR: optionalString,
  COOKIE_SECURE: z.enum(["true", "false", "1", "0"]).optional(),
  /** The Strict-Transport-Security header of every answer. nginx reads the same setting for the web pages. */
  HSTS: z
    .string()
    .trim()
    .regex(
      /^max-age=\d{1,10}(\s*;\s*includeSubDomains)?(\s*;\s*preload)?$/i,
      "must look like max-age=15552000 or max-age=15552000; includeSubDomains",
    )
    .optional(),
  HSTS_DIRECTIVE: z
    .undefined({
      error:
        "was replaced by HSTS, which takes only the value and covers the API too. For example HSTS=max-age=15552000",
    })
    .optional(),
});

/** A setting that is there but blank counts as not set, so a line without a value in an env file gives the default. */
function withoutBlanks(
  source: Readonly<Record<string, string | undefined>>,
): Record<string, string | undefined> {
  return Object.fromEntries(
    Object.entries(source).filter(([, value]) => value?.trim()),
  );
}

/** Example values; a production deploy still carrying one is a known credential. */
const PLACEHOLDER = /change-?me|replace-?with/i;

function placeholderProblems(
  source: Readonly<Record<string, string | undefined>>,
): string[] {
  return ["GOOGLE_CLIENT_SECRET", "POSTGRES_PASSWORD", "DATABASE_URL"].flatMap(
    (key) =>
      PLACEHOLDER.test(source[key] ?? "")
        ? [key + " still holds an example placeholder; set a real secret."]
        : [],
  );
}

const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

/** Google also allows plain HTTP only for the same computer. */
function isSafeRedirect(uri: string): boolean {
  const { protocol, hostname } = new URL(uri);
  return (
    protocol === "https:" ||
    (protocol === "http:" && LOOPBACK_HOSTS.has(hostname))
  );
}

export type Env = Omit<
  z.output<typeof baseSchema>,
  "APP_ORIGIN" | "COOKIE_SECURE" | "HSTS_DIRECTIVE"
> & {
  APP_ORIGIN: string;
  COOKIE_SECURE: boolean;
};

/** Parses and validates the process environment; throws with every problem listed. */
export function loadEnv(
  source: Readonly<Record<string, string | undefined>> = process.env,
): Env {
  if (source === process.env) {
    loadEnvFiles();
  }
  const result = baseSchema.safeParse(withoutBlanks(source));
  if (!result.success) {
    const problems = result.error.issues.map(
      (i) => (i.path.join(".") || "env") + ": " + i.message,
    );
    throw new Error("Invalid environment:\n  " + problems.join("\n  "));
  }
  const { COOKIE_SECURE, APP_ORIGIN, HSTS_DIRECTIVE: _, ...rest } = result.data;
  const production = rest.NODE_ENV === "production";
  if (production && !APP_ORIGIN)
    throw new Error(
      "Invalid environment:\n  APP_ORIGIN: required. Set it to the address that people open, for example https://shop.example.com",
    );
  const cookieSecure =
    COOKIE_SECURE === undefined
      ? production
      : COOKIE_SECURE === "true" || COOKIE_SECURE === "1";
  const googleConfigCount = [
    rest.GOOGLE_CLIENT_ID,
    rest.GOOGLE_CLIENT_SECRET,
    rest.GOOGLE_REDIRECT_URI,
  ].filter(Boolean).length;
  if (googleConfigCount !== 0 && googleConfigCount !== 3) {
    throw new Error(
      "Invalid environment:\n  GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, and GOOGLE_REDIRECT_URI must be set together.",
    );
  }
  if (
    production &&
    rest.GOOGLE_REDIRECT_URI &&
    !isSafeRedirect(rest.GOOGLE_REDIRECT_URI)
  ) {
    throw new Error(
      "Invalid environment:\n  GOOGLE_REDIRECT_URI must use HTTPS in production, except on localhost.",
    );
  }
  const placeholders = production ? placeholderProblems(source) : [];
  if (placeholders.length > 0)
    throw new Error("Invalid environment:\n  " + placeholders.join("\n  "));
  return {
    ...rest,
    APP_ORIGIN: APP_ORIGIN ?? "http://localhost:5173",
    COOKIE_SECURE: cookieSecure,
  };
}
