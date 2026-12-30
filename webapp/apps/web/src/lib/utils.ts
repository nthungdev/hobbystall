import { type ClassValue, clsx } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]): string {
  return twMerge(clsx(inputs));
}

/** True on macOS/iOS, for ⌘ vs Ctrl labels and modifier checks. */
export const isMac =
  typeof navigator !== "undefined" &&
  /Mac|iPhone|iPad|iPod/.test(navigator.platform || navigator.userAgent);

/** ⌘ on Apple platforms, Ctrl elsewhere. */
export function hasPrimaryModifier(event: {
  metaKey: boolean;
  ctrlKey: boolean;
}): boolean {
  return isMac ? event.metaKey : event.ctrlKey;
}

export const MOD_LABEL = isMac ? "⌘" : "Ctrl";
