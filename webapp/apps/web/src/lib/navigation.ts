import { cleanSeedText, isQueryReady } from "@hobbystall/shared";
import { useCallback } from "react";
import { type Location, useLocation, useNavigate } from "react-router-dom";
import { buildQuery } from "./api-client";

export interface BackgroundState {
  backgroundLocation?: Location;
}

export interface NewTransactionPrefill {
  type: "buy" | "sell";
  product?: string;
  set?: string;
  variant?: string;
  price?: number | null;
  market?: number | null;
  /** PokeWallet card id, to show the preview and keep the link. */
  card?: string;
  productId?: string;
  kind?: "card" | "sealed";
}

export function newTransactionHref(prefill: NewTransactionPrefill): string {
  return (
    "/transactions/new" +
    buildQuery({
      type: prefill.type,
      product: prefill.product,
      set: prefill.set,
      variant: prefill.variant,
      price: prefill.price ?? undefined,
      market: prefill.market ?? undefined,
      card: prefill.card,
      productId: prefill.productId,
      kind: prefill.kind,
    })
  );
}

export function newConversionHref(fromProductId?: string): string {
  return "/conversions/new" + buildQuery({ from: fromProductId });
}

/** `/prices?q=<name without " (Variant)">`; falls back to the plain name when it can't be cleaned. */
export function checkPriceHref(name: string): string {
  let q = name;
  try {
    q = cleanSeedText(name);
  } catch {
    q = name.trim();
  }
  return "/prices" + buildQuery({ q: isQueryReady(q) ? q : undefined });
}

/** Opens a drawer route (/transactions/new, /conversions/new) over the current page. */
export function useOpenDrawer(): (href: string) => void {
  const navigate = useNavigate();
  const location = useLocation();
  return useCallback(
    (href: string) => {
      const state = location.state as BackgroundState | null;
      navigate(href, {
        state: {
          backgroundLocation: state?.backgroundLocation ?? location,
        } satisfies BackgroundState,
      });
    },
    [navigate, location],
  );
}
