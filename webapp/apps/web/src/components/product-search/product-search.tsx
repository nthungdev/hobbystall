import {
  type Card,
  isQueryReady,
  MIN_QUERY_LENGTH,
  type Product,
} from "@hobbystall/shared";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { forwardRef, type KeyboardEvent, useState } from "react";
import { ProgressLine, StatusLine } from "@/components/states";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useDebounced } from "@/hooks/use-debounced";
import { api, apiEnvelope } from "@/lib/api-client";
import { pokewalletErrorMessage } from "@/lib/errors";
import { formatMoney } from "@/lib/format";
import { quotaLine, useQuota } from "@/lib/quota-store";
import { cn } from "@/lib/utils";

interface ProductSearchProps {
  onPickCard: (card: Card) => void;
  onPickProduct?: (product: Product) => void;
  selectedCardId?: string | null;
  /** Extra status (e.g. "Loading price…") from the parent, shown instead of the result count. */
  statusOverride?: { message: string; tone?: "error" | "muted" } | null;
  id?: string;
}

function cardMeta(card: Card): string {
  return [card.number, card.setName || card.setCode, card.rarity]
    .filter(Boolean)
    .join(" · ");
}

const rowClass =
  "flex min-h-11 w-full flex-col items-start gap-0.5 rounded-md px-3 py-2 text-left hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring aria-pressed:bg-accent aria-pressed:text-accent-foreground";

function dedupeSearchCards(
  pages: readonly { data: { cards: Card[] } }[] | undefined,
): Card[] {
  const cards: Card[] = [];
  const seen = new Set<string>();
  for (const page of pages ?? []) {
    for (const card of page.data.cards) {
      if (!seen.has(card.id)) {
        seen.add(card.id);
        cards.push(card);
      }
    }
  }
  return cards;
}

function resolveSearchStatus(args: {
  inputError: string | null;
  searchError: unknown;
  statusOverride?: { message: string; tone?: "error" | "muted" } | null;
  isFetchingNextPage: boolean;
  isFetching: boolean;
  hasData: boolean;
  cardCount: number;
  total: number | null;
}): { message: string; tone?: "error" | "muted" } | null {
  if (args.inputError) return { message: args.inputError, tone: "error" };
  if (args.searchError) {
    return { message: pokewalletErrorMessage(args.searchError), tone: "error" };
  }
  if (args.statusOverride) return args.statusOverride;
  if (args.isFetchingNextPage) return { message: "Loading more…" };
  if (args.isFetching && !args.hasData) return { message: "Searching…" };
  if (!args.hasData) return null;
  return {
    message: args.cardCount
      ? `Showing ${args.cardCount}${args.total !== null ? ` of ${args.total}` : ""}. Pick one to fill the form.`
      : "No products found.",
  };
}

function CatalogProductList({
  products,
  onPickProduct,
}: {
  products: Product[];
  onPickProduct?: (product: Product) => void;
}) {
  if (!products.length) return null;
  return (
    <div>
      <p className="px-1 pb-1 text-xs font-semibold text-muted-foreground">
        In catalog
      </p>
      <ul className="flex flex-col gap-0.5">
        {products.map((product) => (
          <li key={product.id}>
            <button
              type="button"
              className={rowClass}
              onClick={() => onPickProduct?.(product)}
            >
              <span className="font-medium">{product.displayName}</span>
              <span className="text-xs text-muted-foreground">
                {[
                  product.setName ?? product.category,
                  product.marketPrice !== null
                    ? `Market ${formatMoney(product.marketPrice)}`
                    : null,
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

function PokewalletCardList({
  cards,
  showHeading,
  selectedCardId,
  onPickCard,
}: {
  cards: Card[];
  showHeading: boolean;
  selectedCardId?: string | null;
  onPickCard: (card: Card) => void;
}) {
  if (!cards.length) return null;
  return (
    <div>
      {showHeading ? (
        <p className="px-1 pb-1 text-xs font-semibold text-muted-foreground">
          PokeWallet
        </p>
      ) : null}
      <ul
        aria-label="Search results"
        className="flex max-h-72 flex-col gap-0.5 overflow-y-auto rounded-lg border p-1"
      >
        {cards.map((card) => (
          <li key={card.id}>
            <button
              type="button"
              aria-pressed={card.id === selectedCardId}
              className={rowClass}
              onClick={() => onPickCard(card)}
            >
              <span className="flex items-center gap-1.5 font-medium">
                {card.name || card.id}
                {card.productType === "sealed" ? (
                  <Badge tone="outline">Sealed</Badge>
                ) : null}
              </span>
              {cardMeta(card) ? (
                <span className="text-xs text-muted-foreground">
                  {cardMeta(card)}
                </span>
              ) : null}
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * PokeWallet search runs only on Enter or the Search button (quota); the local catalog autocomplete
 * runs as you type. Not a <form>, so it can live inside the trade form.
 */
export const ProductSearch = forwardRef<HTMLInputElement, ProductSearchProps>(
  function ProductSearch(
    {
      onPickCard,
      onPickProduct,
      selectedCardId,
      statusOverride,
      id = "product-search",
    },
    ref,
  ) {
    const quota = useQuota();
    const [text, setText] = useState("");
    const [query, setQuery] = useState("");
    const [inputError, setInputError] = useState<string | null>(null);
    const local = useDebounced(text.trim(), 200);

    const catalog = useQuery({
      queryKey: ["products", "autocomplete", local],
      queryFn: ({ signal }) =>
        api("products.list", { query: { q: local, pageSize: 5 }, signal }),
      enabled: !!onPickProduct && local.length >= 2,
      staleTime: 30_000,
    });

    const search = useInfiniteQuery({
      queryKey: ["pokewallet", "search", query, ""],
      queryFn: ({ pageParam, signal }) =>
        apiEnvelope("pokewallet.search", {
          query: { q: query, page: pageParam },
          signal,
        }),
      initialPageParam: 1,
      getNextPageParam: (last) =>
        last.data.hasMore ? last.data.page + 1 : undefined,
      enabled: !!query,
      staleTime: 15 * 60_000,
      retry: false,
    });

    const cards = dedupeSearchCards(search.data?.pages);
    const total = search.data?.pages.at(-1)?.data.total ?? null;

    const run = () => {
      const clean = text.replace(/\s+/g, " ").trim();
      if (!clean) return setInputError("Enter something to search for.");
      if (!isQueryReady(clean))
        return setInputError(`Type at least ${MIN_QUERY_LENGTH} characters.`);
      setInputError(null);
      setQuery(clean);
    };

    const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
      if (event.key === "Enter" && !event.metaKey && !event.ctrlKey) {
        event.preventDefault();
        run();
      }
    };

    const status = resolveSearchStatus({
      inputError,
      searchError: search.error,
      statusOverride,
      isFetchingNextPage: search.isFetchingNextPage,
      isFetching: search.isFetching,
      hasData: Boolean(search.data),
      cardCount: cards.length,
      total,
    });

    const products =
      onPickProduct && local.length >= 2 ? (catalog.data ?? []) : [];

    return (
      <div className="flex flex-col gap-2">
        <label htmlFor={id} className="text-sm font-medium">
          Find product
        </label>
        <div className="flex gap-2">
          <Input
            ref={ref}
            id={id}
            type="search"
            value={text}
            maxLength={200}
            placeholder="Name or name + number"
            aria-describedby={`${id}-status`}
            onChange={(e) => {
              setText(e.target.value);
              setInputError(null);
            }}
            onKeyDown={onKeyDown}
          />
          <Button
            type="button"
            variant="outline"
            onClick={run}
            className="shrink-0"
          >
            Search
          </Button>
        </div>
        <ProgressLine active={search.isFetching} />
        <StatusLine id={`${id}-status`} tone={status?.tone}>
          {status?.message}
        </StatusLine>
        <CatalogProductList products={products} onPickProduct={onPickProduct} />
        <PokewalletCardList
          cards={cards}
          showHeading={products.length > 0}
          selectedCardId={selectedCardId}
          onPickCard={onPickCard}
        />
        {search.hasNextPage && cards.length ? (
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => void search.fetchNextPage()}
            disabled={search.isFetchingNextPage}
            className={cn("self-start")}
          >
            {search.isFetchingNextPage ? "Loading more…" : "Load more"}
          </Button>
        ) : null}
        <p className="tabular text-xs text-muted-foreground">
          {quotaLine(quota)}
        </p>
      </div>
    );
  },
);
