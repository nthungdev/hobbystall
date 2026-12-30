/** "YYYY-MM-DD" for `now` in the given IANA time zone. */
export function todayIn(timeZone: string, now: Date = new Date()): string {
  // en-CA formats as YYYY-MM-DD.
  return new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}

function parseDay(day: string): Date {
  return new Date(day + "T00:00:00Z");
}

function formatDay(date: Date): string {
  return date.toISOString().slice(0, 10);
}

export function addDays(day: string, days: number): string {
  const date = parseDay(day);
  date.setUTCDate(date.getUTCDate() + days);
  return formatDay(date);
}

/** Inclusive day count from `from` to `to`. */
export function daySpan(from: string, to: string): number {
  return (
    Math.round(
      (parseDay(to).getTime() - parseDay(from).getTime()) / 86_400_000,
    ) + 1
  );
}

/** First and last day of the month containing `day`. */
export function monthBounds(day: string): { from: string; to: string } {
  const date = parseDay(day);
  const first = new Date(
    Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1),
  );
  const last = new Date(
    Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0),
  );
  return { from: formatDay(first), to: formatDay(last) };
}

export function isoTimestamp(date: Date): string;
export function isoTimestamp(date: Date | null): string | null;
export function isoTimestamp(date: Date | null): string | null {
  return date ? date.toISOString() : null;
}
