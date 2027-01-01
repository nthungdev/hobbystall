import {
  AMBIGUOUS_SET_MESSAGE,
  type Card,
  facets as computeFacets,
  filterCards,
  hasPrices,
  headlinePrice,
  isQueryReady,
  MIN_QUERY_LENGTH,
  SORT_KEYS,
  type SortKey,
  sortCards,
} from "@hobbystall/shared";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { Search } from "lucide-react";
import {
  type FormEvent,
  type KeyboardEvent,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { Link } from "react-router-dom";
import { useAuth } from "@/components/auth/auth-provider";
import { copyPrice, priceHref } from "@/components/pricing/price-block";
import { EmptyState, ProgressLine, StatusLine } from "@/components/states";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { SkeletonRows } from "@/components/ui/skeleton";
import { useIsDesktop } from "@/hooks/use-media-query";
import { useThumbnails } from "@/hooks/use-thumbnails";
import { api, apiEnvelope, isApiError } from "@/lib/api-client";
import { pokewalletErrorKind, pokewalletErrorMessage } from "@/lib/errors";
import { useHotkeys } from "@/lib/hotkeys";
import { useOpenDrawer } from "@/lib/navigation";
import { quotaLine, useQuota } from "@/lib/quota-store";
import { pushRecent } from "@/lib/recent";
import { useUrlState } from "@/lib/url-state";
import { CardDetail } from "./card-detail";
import {
  DEFAULT_FILTERS,
  FilterBar,
  FilterPanel,
  type PriceFilters,
  type ProductFilterValue,
} from "./filter-bar";
import { ResultRow } from "./result-row";

const FIFTEEN_MIN = 15 * 60_000;
const SIX_HOURS = 6 * 3_600_000;

function readFilters(params: URLSearchParams): PriceFilters {
  const product = params.get("product");
  const sort = params.get("sort");
  return {
    productType: product === "card" || product === "sealed" ? product : "all",
    rarity: params.get("rarity") ?? "",
    cardType: params.get("type") ?? "",
    variant: params.get("variant") ?? "",
    minPrice: params.get("min") ?? "",
    maxPrice: params.get("max") ?? "",
    sort: (SORT_KEYS as readonly string[]).includes(sort ?? "")
      ? (sort as SortKey)
      : "relevance",
  };
}

function filtersPatch(f: PriceFilters) {
  return {
    product:
      f.productType === "all" ? null : (f.productType as ProductFilterValue),
    rarity: f.rarity,
    type: f.cardType,
    variant: f.variant,
    min: f.minPrice,
    max: f.maxPrice,
    sort: f.sort === "relevance" ? null : f.sort,
  };
}

function setError(error: unknown): string {
  // The API turns PokeWallet's set-code disambiguation into a 400.
  if (
    isApiError(error) &&
    error.status === 400 &&
    /several sets|disambig/i.test(error.message)
  )
    return AMBIGUOUS_SET_MESSAGE;
  return pokewalletErrorMessage(error);
}

type StatusState = {
  message: string;
  tone?: "error" | "success" | "muted";
};

function computePricesStatus({
  inputStatus,
  text,
  q,
  actionStatus,
  searchError,
  loading,
  isFetchingNextPage,
  cardsCount,
  visibleCount,
  total,
}: {
  inputStatus: string | null;
  text: string;
  q: string;
  actionStatus: StatusState | null;
  searchError: string | null;
  loading: boolean;
  isFetchingNextPage: boolean;
  cardsCount: number;
  visibleCount: number;
  total: number | null;
}): StatusState | null {
  if (inputStatus) return { message: inputStatus, tone: "error" };
  const liveTyping =
    text.trim() && !isQueryReady(text)
      ? "Type at least " + MIN_QUERY_LENGTH + " characters."
      : null;
  if (liveTyping && text.trim() !== q) return { message: liveTyping };
  if (actionStatus) return actionStatus;
  if (searchError) return { message: searchError, tone: "error" };
  if (loading) return { message: "Loading…" };
  if (isFetchingNextPage) return { message: "Loading more…" };
  if (!cardsCount) return null;
  const totalSuffix = total !== null ? " (" + total + " total)" : "";
  return {
    message:
      "Showing " +
      visibleCount +
      " of " +
      cardsCount +
      " loaded" +
      totalSuffix +
      ".",
  };
}

function nextFocusIndex(key: string, index: number, length: number): number {
  if (key === "ArrowDown") return Math.min(length - 1, index + 1);
  if (key === "ArrowUp") return Math.max(0, index - 1);
  if (key === "Home") return 0;
  if (key === "End") return length - 1;
  return -1;
}

function PricesListBody({
  mode,
  loading,
  error,
  searchError,
  errorKind,
  isAdmin,
  cardsCount,
  visible,
  productType,
  selectedId,
  desktop,
  opened,
  isFetching,
  detailNode,
  rowRefs,
  onSelect,
  onRowKeyDown,
  onResetFilters,
}: {
  mode: "idle" | "search" | "set";
  loading: boolean;
  error: unknown;
  searchError: string | null;
  errorKind: ReturnType<typeof pokewalletErrorKind> | null;
  isAdmin: boolean;
  cardsCount: number;
  visible: Card[];
  productType: PriceFilters["productType"];
  selectedId: string;
  desktop: boolean;
  opened: Set<string>;
  isFetching: boolean;
  detailNode: React.ReactNode;
  rowRefs: React.MutableRefObject<Map<string, HTMLButtonElement>>;
  onSelect: (card: Card) => void;
  onRowKeyDown: (
    event: KeyboardEvent<HTMLButtonElement>,
    index: number,
  ) => void;
  onResetFilters: () => void;
}) {
  const tcgplayer = useThumbnails().data?.tcgplayer === true;
  if (mode === "idle") {
    return (
      <EmptyState
        icon={Search}
        title="Search by name, number or set, or pick a set under Filters."
      />
    );
  }
  if (loading) return <SkeletonRows count={6} />;
  if (error && !cardsCount) {
    const showSettingsLink =
      (errorKind === "key-missing" || errorKind === "bad-key") && isAdmin;
    return (
      <div
        role="alert"
        className="flex flex-col gap-2 px-3 py-6 text-base text-destructive"
      >
        <p>{searchError}</p>
        {showSettingsLink ? (
          <Link
            to="/settings/integrations"
            className="text-sm font-medium text-primary underline-offset-4 hover:underline"
          >
            Open Settings → Integrations
          </Link>
        ) : null}
      </div>
    );
  }
  if (!cardsCount) {
    return (
      <EmptyState
        title={
          productType === "sealed" ? "No products found." : "No cards found."
        }
      />
    );
  }
  if (!visible.length) {
    return (
      <EmptyState
        title="No cards match these filters."
        action={
          <Button variant="outline" size="sm" onClick={onResetFilters}>
            Reset filters
          </Button>
        }
      />
    );
  }
  const focusTarget = visible.some((c) => c.id === selectedId)
    ? selectedId
    : visible[0]?.id;
  return (
    <ul aria-label="Results" aria-busy={isFetching}>
      {visible.map((card, index) => (
        <ResultRow
          key={card.id}
          ref={(node) => {
            if (node) rowRefs.current.set(card.id, node);
            else rowRefs.current.delete(card.id);
          }}
          card={card}
          selected={card.id === selectedId}
          accordion={!desktop}
          opened={opened.has(card.id)}
          tcgplayer={tcgplayer}
          tabIndex={card.id === focusTarget ? 0 : -1}
          detailId={"card-detail-" + card.id}
          onSelect={() => onSelect(card)}
          onKeyDown={(event) => onRowKeyDown(event, index)}
        >
          {!desktop && card.id === selectedId ? detailNode : null}
        </ResultRow>
      ))}
    </ul>
  );
}

function collectCards(
  pages: { data: { cards: Card[] } }[] | undefined,
  overrides: Record<string, Card>,
): Card[] {
  const seen = new Set<string>();
  const out: Card[] = [];
  for (const page of pages ?? []) {
    for (const card of page.data.cards) {
      if (seen.has(card.id)) continue;
      seen.add(card.id);
      out.push(overrides[card.id] ?? card);
    }
  }
  return out;
}

function computeSearchError(
  error: unknown,
  mode: "idle" | "search" | "set",
): string | null {
  if (!error) return null;
  return mode === "set" ? setError(error) : pokewalletErrorMessage(error);
}

function usePricesHotkeys({
  selected,
  canEdit,
  onTogglePanel,
  onActionStatus,
  onOpenDrawer,
}: {
  selected: Card | null;
  canEdit: boolean;
  onTogglePanel: () => void;
  onActionStatus: (status: {
    message: string;
    tone?: "success" | "muted";
  }) => void;
  onOpenDrawer: (href: string) => void;
}) {
  const headlineOfSelected = selected ? headlinePrice(selected) : null;
  const headlinePriceEntry =
    selected?.tcgplayer?.prices.find(
      (p) => p.variant === headlineOfSelected?.variant,
    ) ?? null;

  useHotkeys({
    f: onTogglePanel,
    c: () => {
      if (headlineOfSelected)
        void copyPrice(
          headlineOfSelected.value,
          (message, tone) => onActionStatus({ message, tone }),
          () => undefined,
        );
    },
    ...(canEdit
      ? {
          b: () =>
            selected &&
            headlinePriceEntry &&
            onOpenDrawer(priceHref(selected, headlinePriceEntry, "buy")),
          s: () =>
            selected &&
            headlinePriceEntry &&
            onOpenDrawer(priceHref(selected, headlinePriceEntry, "sell")),
        }
      : {}),
  });
}

function resolveMode(setId: string, q: string): "idle" | "search" | "set" {
  if (setId) return "set";
  return isQueryReady(q) ? "search" : "idle";
}

function validateSearchInput(text: string): {
  clean?: string;
  error?: string;
} {
  const clean = text.replace(/\s+/g, " ").trim();
  if (!clean) return { error: "Enter something to search for." };
  if (!isQueryReady(clean))
    return { error: "Type at least " + MIN_QUERY_LENGTH + " characters." };
  return { clean };
}

function usePricesData({
  mode,
  q,
  setId,
  lang,
  panelOpen,
  selectedId,
  filters,
  overrides,
  onDetailLoaded,
}: {
  mode: "idle" | "search" | "set";
  q: string;
  setId: string;
  lang: string;
  panelOpen: boolean;
  selectedId: string;
  filters: PriceFilters;
  overrides: Record<string, Card>;
  onDetailLoaded: (card: Card) => void;
}) {
  const results = useInfiniteQuery({
    queryKey: ["pokewallet", mode, mode === "set" ? setId : q, lang],
    queryFn: ({ pageParam, signal }) =>
      mode === "set"
        ? apiEnvelope("pokewallet.setCards", {
            params: { setId },
            query: { page: pageParam, lang },
            signal,
          })
        : apiEnvelope("pokewallet.search", {
            query: { q, page: pageParam, lang },
            signal,
          }),
    initialPageParam: 1,
    getNextPageParam: (last) =>
      last.data.hasMore ? last.data.page + 1 : undefined,
    enabled: mode !== "idle",
    staleTime: FIFTEEN_MIN,
    gcTime: FIFTEEN_MIN,
    retry: false,
  });

  const sets = useQuery({
    queryKey: ["pokewallet", "sets"],
    queryFn: ({ signal }) => api("pokewallet.sets", { signal }),
    enabled: panelOpen || !!setId,
    staleTime: SIX_HOURS,
    gcTime: SIX_HOURS,
    retry: false,
  });

  const cards = useMemo(
    () => collectCards(results.data?.pages, overrides),
    [results.data, overrides],
  );
  const lastPage = results.data?.pages[results.data.pages.length - 1]?.data;
  const visible = useMemo(
    () => sortCards(filterCards(cards, filters), filters.sort),
    [cards, filters],
  );
  const facetValues = useMemo(() => computeFacets(cards), [cards]);
  const selected = cards.find((c) => c.id === selectedId) ?? null;

  const detail = useQuery({
    queryKey: ["pokewallet", "card", selectedId, lang],
    queryFn: ({ signal }) =>
      api("pokewallet.card", {
        params: { id: selectedId },
        query: { lang },
        signal,
      }),
    enabled: !!selected && !hasPrices(selected) && !overrides[selectedId],
    staleTime: FIFTEEN_MIN,
    retry: false,
  });
  useEffect(() => {
    if (detail.data) onDetailLoaded(detail.data);
  }, [detail.data, onDetailLoaded]);

  return {
    results,
    sets,
    cards,
    lastPage,
    visible,
    facetValues,
    selected,
    detail,
  };
}

function readPriceParams(params: URLSearchParams) {
  return {
    q: params.get("q") ?? "",
    setId: params.get("set") ?? "",
    lang: params.get("lang") ?? "",
    selectedId: params.get("card") ?? "",
    filters: readFilters(params),
  };
}

function PricesDetailPane({
  desktop,
  detailNode,
}: {
  desktop: boolean;
  detailNode: React.ReactNode;
}) {
  if (!desktop) return null;
  return (
    <section
      aria-label="Card detail"
      className="hidden min-w-0 flex-1 overflow-y-auto p-6 lg:block"
    >
      {detailNode ?? (
        <EmptyState title="Select a card to see TCGplayer prices." />
      )}
    </section>
  );
}

export default function PricesPage() {
  const [params, update] = useUrlState();
  const { can } = useAuth();
  const desktop = useIsDesktop();
  const openDrawer = useOpenDrawer();
  const quota = useQuota();
  const { q, setId, lang, selectedId, filters } = readPriceParams(params);

  const [text, setText] = useState(q);
  const [inputStatus, setInputStatus] = useState<string | null>(null);
  const [actionStatus, setActionStatus] = useState<{
    message: string;
    tone?: "success" | "muted";
  } | null>(null);
  const [panelOpen, setPanelOpen] = useState(!!setId);
  const [overrides, setOverrides] = useState<Record<string, Card>>({});
  const [opened, setOpened] = useState<Set<string>>(
    () => new Set(selectedId ? [selectedId] : []),
  );
  const searchRef = useRef<HTMLInputElement>(null);
  const chipRef = useRef<HTMLButtonElement>(null);
  const rowRefs = useRef(new Map<string, HTMLButtonElement>());
  const [focusId, setFocusId] = useState<string | null>(null);

  useEffect(() => setText(q), [q]);

  const mode = resolveMode(setId, q);
  const onDetailLoaded = useMemo(
    () => (card: Card) => setOverrides((o) => ({ ...o, [card.id]: card })),
    [],
  );
  const {
    results,
    sets,
    cards,
    lastPage,
    visible,
    facetValues,
    selected,
    detail,
  } = usePricesData({
    mode,
    q,
    setId,
    lang,
    panelOpen,
    selectedId,
    filters,
    overrides,
    onDetailLoaded,
  });

  useEffect(() => {
    if (focusId) {
      rowRefs.current.get(focusId)?.focus();
      setFocusId(null);
    }
  }, [focusId]);

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    const checked = validateSearchInput(text);
    if (checked.error || !checked.clean) {
      setInputStatus(checked.error ?? null);
      return;
    }
    setInputStatus(null);
    setActionStatus(null);
    pushRecent({
      kind: "search",
      label: checked.clean,
      href: "/prices?q=" + encodeURIComponent(checked.clean),
    });
    update({ q: checked.clean, set: null, card: null });
  };

  const changeFilters = (next: PriceFilters) =>
    update(filtersPatch(next), { replace: true });
  const resetFilters = () =>
    update(filtersPatch(DEFAULT_FILTERS), { replace: true });

  const select = (card: Card) => {
    const open = !(selectedId === card.id && !desktop);
    setOpened((s) => new Set(s).add(card.id));
    update({ card: open ? card.id : null }, { replace: true });
  };

  const onRowKeyDown = (
    event: KeyboardEvent<HTMLButtonElement>,
    index: number,
  ) => {
    const next = nextFocusIndex(event.key, index, visible.length);
    if (next === -1) return;
    event.preventDefault();
    const card = visible[next];
    if (card) setFocusId(card.id);
  };

  usePricesHotkeys({
    selected,
    canEdit: can("editor"),
    onTogglePanel: () => setPanelOpen((o) => !o),
    onActionStatus: setActionStatus,
    onOpenDrawer: openDrawer,
  });

  const loading = results.isPending && mode !== "idle";
  const fetching = results.isFetching || detail.isFetching || sets.isFetching;
  const errorKind = results.error ? pokewalletErrorKind(results.error) : null;
  const searchError = computeSearchError(results.error, mode);
  const status = computePricesStatus({
    inputStatus,
    text,
    q,
    actionStatus,
    searchError,
    loading,
    isFetchingNextPage: results.isFetchingNextPage,
    cardsCount: cards.length,
    visibleCount: visible.length,
    total: lastPage?.total ?? null,
  });

  const detailError = detail.error
    ? pokewalletErrorMessage(detail.error)
    : null;
  const detailNode = selected ? (
    <CardDetail
      card={selected}
      loading={detail.isPending && detail.fetchStatus !== "idle"}
      error={detailError}
      onStatus={(message, tone) => setActionStatus({ message, tone })}
    />
  ) : null;

  return (
    <div className="flex min-h-[calc(100dvh-56px-56px)] flex-col md:min-h-[calc(100dvh-56px)] lg:h-[calc(100dvh-56px)] lg:min-h-0 lg:flex-row lg:overflow-hidden">
      <section
        aria-labelledby="prices-title"
        className="flex min-w-0 flex-col gap-3 px-4 py-4 md:px-6 lg:w-[420px] lg:shrink-0 lg:overflow-y-auto lg:border-r lg:px-4"
      >
        <h1 id="prices-title" className="text-2xl font-semibold tracking-tight">
          Price Checker
        </h1>
        <search aria-label="PokeWallet">
          <form onSubmit={onSubmit} className="flex flex-col gap-1">
            <div className="flex gap-2">
              <Input
                ref={searchRef}
                data-page-search
                type="search"
                value={text}
                maxLength={200}
                placeholder="Name, number or set"
                aria-label="Search cards"
                aria-describedby="prices-status"
                onChange={(e) => {
                  setText(e.target.value);
                  setInputStatus(null);
                }}
              />
              <Button type="submit" className="shrink-0">
                Search
              </Button>
            </div>
            <ProgressLine active={fetching} />
          </form>
        </search>
        <FilterBar
          filters={filters}
          onChange={changeFilters}
          panelOpen={panelOpen}
          onPanelOpenChange={setPanelOpen}
          chipRef={chipRef}
          panelId="price-filters"
        />
        <FilterPanel
          id="price-filters"
          open={panelOpen}
          filters={filters}
          onChange={changeFilters}
          facets={facetValues}
          sets={sets.data}
          setsLoading={sets.isFetching}
          setId={setId}
          onSetChange={(id) => update({ set: id || null, card: null })}
          lang={lang}
          onLangChange={(value) => update({ lang: value || null, card: null })}
          onReset={resetFilters}
        />
        {sets.error && panelOpen ? (
          <p className="text-sm text-destructive">
            {pokewalletErrorMessage(sets.error)}
          </p>
        ) : null}
        <StatusLine id="prices-status" tone={status?.tone}>
          {status?.message}
        </StatusLine>
        {/* shrink-0: overflow-hidden lets a flex child shrink, which cuts off the rows and leaves the pane nothing to scroll. */}
        <div className="shrink-0 overflow-hidden rounded-lg border bg-card">
          <PricesListBody
            mode={mode}
            loading={loading}
            error={results.error}
            searchError={searchError}
            errorKind={errorKind}
            isAdmin={can("admin")}
            cardsCount={cards.length}
            visible={visible}
            productType={filters.productType}
            selectedId={selectedId}
            desktop={desktop}
            opened={opened}
            isFetching={results.isFetching}
            detailNode={detailNode}
            rowRefs={rowRefs}
            onSelect={select}
            onRowKeyDown={onRowKeyDown}
            onResetFilters={resetFilters}
          />
        </div>
        {results.hasNextPage && cards.length ? (
          <Button
            variant="outline"
            className="w-full"
            onClick={() => void results.fetchNextPage()}
            disabled={results.isFetchingNextPage}
          >
            {results.isFetchingNextPage ? "Loading more…" : "Load more"}
          </Button>
        ) : null}
        <p className="tabular mt-auto pt-2 text-xs text-muted-foreground">
          {quotaLine(quota)}
        </p>
      </section>
      <PricesDetailPane desktop={desktop} detailNode={detailNode} />
    </div>
  );
}
