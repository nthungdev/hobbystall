import type { Quota } from "@hobbystall/shared";
import { useSyncExternalStore } from "react";

let current: Quota | null = null;
const listeners = new Set<() => void>();

export const quotaStore = {
  get: (): Quota | null => current,
  set(next: Quota | null): void {
    if (
      next &&
      current &&
      next.hour === current.hour &&
      next.day === current.day
    )
      return;
    current = next;
    for (const l of listeners) l();
  },
  subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
};

export function useQuota(): Quota | null {
  return useSyncExternalStore(
    quotaStore.subscribe,
    quotaStore.get,
    quotaStore.get,
  );
}

/** "Quota left: 97/hr · 990/day", or "Quota left: —" before any request reported it. */
export function quotaLine(quota: Quota | null): string {
  if (!quota || (quota.hour === null && quota.day === null))
    return "Quota left: —";
  const part = (v: number | null) => (v === null ? "—" : String(v));
  return (
    "Quota left: " + part(quota.hour) + "/hr · " + part(quota.day) + "/day"
  );
}
