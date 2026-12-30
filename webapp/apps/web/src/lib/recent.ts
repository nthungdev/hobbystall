import { readStorage, writeStorage } from "./storage";

export interface RecentItem {
  kind: "product" | "search";
  label: string;
  href: string;
}

const KEY = "hobbystall.recent";

export function readRecent(): RecentItem[] {
  const list = readStorage<unknown>(KEY, []);
  return Array.isArray(list)
    ? (list.filter(
        (i) =>
          i &&
          typeof i.label === "string" &&
          typeof i.href === "string" &&
          i.href.startsWith("/"),
      ) as RecentItem[])
    : [];
}

/** Remembers the last 5 opened products or searches for the command palette. */
export function pushRecent(item: RecentItem): void {
  const next = [
    item,
    ...readRecent().filter((i) => i.href !== item.href),
  ].slice(0, 5);
  writeStorage(KEY, next);
}
