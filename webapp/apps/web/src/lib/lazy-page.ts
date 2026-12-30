import { type ComponentType, type LazyExoticComponent, lazy } from "react";

/** The code of a page could not be downloaded. */
export class PageLoadError extends Error {
  constructor(cause: unknown) {
    super("The page could not be loaded.", { cause });
    this.name = "PageLoadError";
  }
}

const RELOADED_KEY = "hobbystall.reloadedFrom";
const MAX_REMEMBERED = 20;

/** The app's own script in `page`, whose name changes with every build; undefined on the dev server. */
function entryScript(page: Document): string | undefined {
  return (
    page
      .querySelector('script[type="module"][src^="/assets/"]')
      ?.getAttribute("src") ?? undefined
  );
}

/** True when the server answers with another build than `entry`, so a reload gets files that exist. */
async function isReplaced(entry: string): Promise<boolean> {
  try {
    const response = await fetch("/", { cache: "no-store" });
    if (!response.ok) return false;
    const served = entryScript(
      new DOMParser().parseFromString(await response.text(), "text/html"),
    );
    return served !== undefined && served !== entry;
  } catch {
    return false;
  }
}

/** Notes that this tab reloads from build `entry`; false when it did before or cannot remember it. */
function claimReload(entry: string): boolean {
  try {
    const seen = (window.sessionStorage.getItem(RELOADED_KEY) ?? "").split(" ");
    if (seen.includes(entry)) return false;
    window.sessionStorage.setItem(
      RELOADED_KEY,
      [...seen, entry].slice(-MAX_REMEMBERED).join(" "),
    );
    return true;
  } catch {
    return false;
  }
}

/**
 * A deploy removes the files of the version an open tab runs. When that happened, this reloads the tab, at most once per
 * version, so it cannot loop. In every other case it throws, and the page shows a message with a Reload button.
 */
async function recover(cause: unknown): Promise<never> {
  const entry = entryScript(document);
  if (entry && (await isReplaced(entry)) && claimReload(entry)) {
    window.location.reload();
    // Keeps the loading state on screen until the browser leaves the page.
    return new Promise<never>(() => undefined);
  }
  throw new PageLoadError(cause);
}

/** `React.lazy` for pages and drawers, for tabs that stay open across a deploy. */
export function lazyPage<T extends ComponentType>(
  load: () => Promise<{ default: T }>,
): LazyExoticComponent<T> {
  return lazy(() => load().catch(recover));
}
