import { type Logger, pino } from "pino";

export type { Logger };

const REDACT_PATHS = [
  "client_secret",
  "clientSecret",
  "id_token",
  "access_token",
  "apiKey",
  "token",
  "cookie",
  "*.client_secret",
  "*.clientSecret",
  "*.id_token",
  "*.access_token",
  "*.apiKey",
  "*.token",
  "*.cookie",
  "headers.cookie",
  'headers["x-api-key"]',
  "req.headers.cookie",
  'req.headers["x-api-key"]',
];

export function createLogger(level: string = "info"): Logger {
  return pino({
    level,
    redact: { paths: REDACT_PATHS, censor: "[redacted]" },
    base: undefined,
  });
}
