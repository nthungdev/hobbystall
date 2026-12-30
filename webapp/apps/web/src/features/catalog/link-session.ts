import type { Card, Product } from "@hobbystall/shared";
import type { ScoredCard } from "./pokewallet-match";

/** Most products one linking session can hold (one catalog page); each costs one or two PokeWallet lookups. */
export const MAX_LINK_SELECTION = 50;
/** Above this many products the catalog asks before starting, showing the lookup count. */
export const CONFIRM_LINK_SELECTION = 20;

export type LinkRowStatus = {
  state: "linked" | "failed" | "skipped" | "excluded";
  message: string;
};

export type LinkSession = {
  id: string;
  /** Fixed for the whole session: the catalog order at the moment linking started. */
  products: Product[];
  stock: Record<string, number>;
  /** Catalog URL (path + search) to return to. */
  returnTo: string;
  picked: Record<string, Card>;
  status: Record<string, LinkRowStatus>;
  /** PokeWallet match results per product, so a row never looks up twice in a session. */
  matches: Record<string, ScoredCard[]>;
};

const KEY = "catalog.link-session";

export function isLinkable(product: Product): boolean {
  return !(
    product.pokewalletCardId ||
    product.archivedAt ||
    product.mergedIntoId
  );
}

export function readLinkSession(): LinkSession | null {
  try {
    const raw = sessionStorage.getItem(KEY);
    if (!raw) return null;
    const session = JSON.parse(raw) as LinkSession;
    return Array.isArray(session.products) ? session : null;
  } catch {
    return null;
  }
}

export function writeLinkSession(session: LinkSession): void {
  try {
    sessionStorage.setItem(KEY, JSON.stringify(session));
  } catch {
    // Storage full or blocked: the session still works for this page view.
  }
}

export function startLinkSession(
  products: Product[],
  stock: Record<string, number>,
  returnTo: string,
): LinkSession {
  const session: LinkSession = {
    id: Date.now().toString(36),
    products: products.filter(isLinkable).slice(0, MAX_LINK_SELECTION),
    stock,
    returnTo,
    picked: {},
    status: {},
    matches: {},
  };
  writeLinkSession(session);
  return session;
}

/** "This will look up 30 products on PokeWallet (up to 60 requests if names need a retry)." */
export function lookupEstimate(count: number): string {
  return `This will look up ${count} product${count === 1 ? "" : "s"} on PokeWallet (up to ${count * 2} requests if a name-only retry is needed). Results are kept for this session, so no product is looked up twice.`;
}

export type LinkSelectionSummary = {
  /** Products that will go to the linking page: linkable ones, in the given order, capped at MAX_LINK_SELECTION. */
  toLink: Product[];
  linkable: number;
  capped: boolean;
  /** Button text, e.g. "Link to PokeWallet", "Link 8 of 12 (4 already linked)", "Link 50 of 63 (limit 50)". */
  label: string;
  /** Set when nothing in the selection can be linked. */
  disabledReason: string | null;
};

/** What the selection bar's Link action does with a selection that may include linked or archived products. */
export function summarizeLinkSelection(
  selected: Product[],
): LinkSelectionSummary {
  const linkable = selected.filter(isLinkable);
  const linked = selected.filter((product) => product.pokewalletCardId).length;
  const archived = selected.filter(
    (product) => !product.pokewalletCardId && product.archivedAt,
  ).length;
  const other = selected.length - linkable.length - linked - archived;
  const reasons = [
    linked && `${linked} already linked`,
    archived && `${archived} archived`,
    other && `${other} merged`,
  ].filter(Boolean) as string[];
  const capped = linkable.length > MAX_LINK_SELECTION;
  const toLink = linkable.slice(0, MAX_LINK_SELECTION);
  if (!linkable.length) {
    return {
      toLink,
      linkable: 0,
      capped,
      label: "Link to PokeWallet",
      disabledReason: selected.length
        ? `None of the selection can be linked (${reasons.join(", ")}).`
        : null,
    };
  }
  const notes = [
    ...(capped ? [`limit ${MAX_LINK_SELECTION}`] : []),
    ...reasons,
  ];
  const label = notes.length
    ? `Link ${toLink.length} of ${selected.length} (${notes.join(", ")})`
    : "Link to PokeWallet";
  return {
    toLink,
    linkable: linkable.length,
    capped,
    label,
    disabledReason: null,
  };
}

const SELECTION_KEY = "catalog.link-selection";

/** The catalog selection when linking started, restored when the user comes back from the linking page. */
/** `key` is the catalog history entry's location key: Back returns to that same entry. */
export type SavedCatalogSelection = {
  key: string;
  search: string;
  sessionId: string;
  ids: string[];
};

export function saveCatalogSelection(selection: SavedCatalogSelection): void {
  try {
    sessionStorage.setItem(SELECTION_KEY, JSON.stringify(selection));
  } catch {
    // Restoring the selection is a convenience only.
  }
}

/** Reads and removes the saved selection, so it is restored at most once. */
export function takeCatalogSelection(): SavedCatalogSelection | null {
  try {
    const raw = sessionStorage.getItem(SELECTION_KEY);
    sessionStorage.removeItem(SELECTION_KEY);
    const saved = raw ? (JSON.parse(raw) as SavedCatalogSelection) : null;
    return saved && Array.isArray(saved.ids) ? saved : null;
  } catch {
    return null;
  }
}
