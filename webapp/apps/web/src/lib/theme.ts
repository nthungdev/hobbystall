import { useEffect, useState } from "react";
import { readStorage, writeStorage } from "./storage";

export type ThemePreference = "system" | "light" | "dark";
const KEY = "hobbystall.theme";

function systemDark(): boolean {
  return (
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-color-scheme: dark)").matches
  );
}

export function applyTheme(pref: ThemePreference): void {
  const dark = pref === "dark" || (pref === "system" && systemDark());
  document.documentElement.dataset.theme = dark ? "dark" : "light";
}

export function initTheme(): void {
  applyTheme(readStorage<ThemePreference>(KEY, "system"));
}

export function useTheme(): [ThemePreference, (pref: ThemePreference) => void] {
  const [pref, setPref] = useState<ThemePreference>(() =>
    readStorage<ThemePreference>(KEY, "system"),
  );
  useEffect(() => {
    applyTheme(pref);
    writeStorage(KEY, pref);
    if (pref !== "system" || typeof window.matchMedia !== "function")
      return undefined;
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const onChange = () => applyTheme("system");
    media.addEventListener("change", onChange);
    return () => media.removeEventListener("change", onChange);
  }, [pref]);
  return [pref, setPref];
}
