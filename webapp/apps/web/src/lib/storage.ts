/** localStorage/sessionStorage access that never throws (private mode, quota, disabled storage). */
function safe(kind: "local" | "session"): Storage | null {
  try {
    return kind === "local" ? window.localStorage : window.sessionStorage;
  } catch {
    return null;
  }
}

export function readStorage<T>(
  key: string,
  fallback: T,
  kind: "local" | "session" = "local",
): T {
  try {
    const raw = safe(kind)?.getItem(key);
    return raw === null || raw === undefined
      ? fallback
      : (JSON.parse(raw) as T);
  } catch {
    return fallback;
  }
}

export function writeStorage(
  key: string,
  value: unknown,
  kind: "local" | "session" = "local",
): void {
  try {
    if (value === undefined) safe(kind)?.removeItem(key);
    else safe(kind)?.setItem(key, JSON.stringify(value));
  } catch {
    // Storage full or blocked: the preference just won't persist.
  }
}
