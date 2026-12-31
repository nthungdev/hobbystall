import {
  type Card,
  marketPriceForVariant,
  type Product,
  padProductNumber,
  productName,
} from "@hobbystall/shared";
import { useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowLeft,
  ArrowRight,
  Ban,
  Check,
  EyeOff,
  Package,
  RectangleVertical,
  RotateCcw,
  Search,
  TriangleAlert,
} from "lucide-react";
import {
  type ReactNode,
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";
import { Link, useBlocker, useLocation, useNavigate } from "react-router-dom";
import { CardImage } from "@/components/card-image";
import { ProductSearch } from "@/components/product-search/product-search";
import { EmptyState, PageHeader } from "@/components/states";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { useInView } from "@/hooks/use-in-view";
import { ApiRequestError, api } from "@/lib/api-client";
import { errorMessage, pokewalletErrorMessage } from "@/lib/errors";
import { formatMoney } from "@/lib/format";
import { createLimiter } from "@/lib/limiter";
import { quotaLine, useQuota } from "@/lib/quota-store";
import { cn } from "@/lib/utils";
import {
  type LinkRowStatus,
  type LinkSession,
  readLinkSession,
  writeLinkSession,
} from "./link-session";
import {
  bulkSelectBlocker,
  confidenceFor,
  fallbackQuery,
  joinParts,
  matchQuery,
  rankMatches,
  type ScoredCard,
  scoreCard,
} from "./pokewallet-match";

const IMAGE_WIDTH = 48;
const MAX_PARALLEL_SEARCHES = 2;
const KEEP_MATCHES = 8;

/** Caps parallel PokeWallet lookups so a session never bursts the provider quota. */
const limited = createLimiter(MAX_PARALLEL_SEARCHES);

/**
 * Has the API fetch and cache each card, two at a time, while earlier rows are still being linked. The previews are
 * thrown away: `linkOne` asks for its own, so rows are still checked and saved one by one in list order. Each promise
 * resolves to the error that row should report, so a failed card is not requested from PokeWallet twice. Once PokeWallet
 * fails, the remaining rows are left for `linkOne` to fetch.
 */
async function prefetchOneCard(
  product: Product,
  card: Card,
  onFatal: () => void,
): Promise<unknown> {
  try {
    await api("products.link.preview", {
      params: { id: product.id },
      body: { cardId: card.id },
    });
    return undefined;
  } catch (error) {
    const status = error instanceof ApiRequestError ? error.status : 0;
    // A conflict comes after the card was fetched, and an earlier row may resolve it.
    if (status === 409) return undefined;
    if (status !== 404) onFatal();
    return error;
  }
}

function prefetchCards(
  rows: readonly { product: Product; card: Card }[],
): Promise<unknown>[] {
  const next = createLimiter(MAX_PARALLEL_SEARCHES);
  let stopped = false;
  return rows.map(({ product, card }) =>
    next(async () => {
      if (stopped) return undefined;
      return prefetchOneCard(product, card, () => {
        stopped = true;
      });
    }),
  );
}

async function lookUpMatches(
  product: Product,
  signal: AbortSignal,
): Promise<ScoredCard[]> {
  return limited(async () => {
    const first = await api("pokewallet.search", {
      query: { q: matchQuery(product) },
      signal,
    });
    const ranked = rankMatches(product, first.cards);
    const fallback = fallbackQuery(product);
    if (ranked.length || !fallback) return ranked.slice(0, KEEP_MATCHES);
    return rankMatches(
      product,
      (await api("pokewallet.search", { query: { q: fallback }, signal }))
        .cards,
    ).slice(0, KEEP_MATCHES);
  });
}

const kindLabel = (kind: string) => (kind === "sealed" ? "Sealed" : "Card");

/** Market price warning when the product's variant has no PokeWallet price (link saves an empty price). */
function variantWarning(product: Product, card: Card): string | null {
  if (
    product.variant === "Normal" ||
    card.productType === "sealed" ||
    marketPriceForVariant(card, product.variant) !== null
  )
    return null;
  return `This card has no ${product.variant} price, so the market price will be empty.`;
}

function ConfidenceBadge({ match }: { match: ScoredCard }) {
  const percent = Math.round(match.score * 100) + "%";
  if (match.confidence === "high")
    return <Badge tone="buy">{percent} match</Badge>;
  if (match.confidence === "medium")
    return <Badge tone="neutral">{percent} match</Badge>;
  return (
    <Badge tone="warning">
      <TriangleAlert aria-hidden className="size-3" />
      Low · {percent}
    </Badge>
  );
}

function Thumb({ kind, icon }: { kind: string; icon?: ReactNode }) {
  const Icon = kind === "sealed" ? Package : RectangleVertical;
  return (
    <div
      aria-hidden
      className="flex aspect-card shrink-0 items-center justify-center rounded-sm bg-muted text-muted-foreground"
      style={{ width: IMAGE_WIDTH }}
    >
      {icon ?? <Icon className="size-5" />}
    </div>
  );
}

const columnClass = "flex min-w-0 flex-col gap-2 sm:flex-row sm:gap-3";

function SourceColumn({
  product,
  stock,
}: {
  product: Product;
  stock: number | undefined;
}) {
  return (
    <div className={columnClass}>
      <Thumb kind={product.kind} />
      <div className="min-w-0 text-sm">
        <Link
          to={"/catalog/" + product.id}
          className="line-clamp-2 break-words font-medium hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          {product.displayName}
        </Link>
        <p className="truncate text-muted-foreground">
          {joinParts(
            product.setName,
            product.cardNumber && padProductNumber(product.cardNumber),
          ) || "No set or number"}
        </p>
        <p className="truncate text-xs text-muted-foreground">
          {joinParts(
            product.variant,
            kindLabel(product.kind),
            stock !== undefined ? "Stock " + stock : "",
          )}
        </p>
      </div>
    </div>
  );
}

function MatchSkeleton() {
  return (
    <div aria-hidden className={columnClass}>
      <Skeleton
        className="aspect-card shrink-0 rounded-sm"
        style={{ width: IMAGE_WIDTH }}
      />
      <div className="flex min-w-0 flex-1 flex-col gap-1.5 pt-0.5">
        <Skeleton className="h-4 w-4/5" />
        <Skeleton className="h-3.5 w-3/5" />
        <Skeleton className="h-4 w-16" />
      </div>
    </div>
  );
}

function MatchColumn({
  product,
  match,
  picked,
}: {
  product: Product;
  match: ScoredCard;
  picked: boolean;
}) {
  const { card } = match;
  const price = marketPriceForVariant(card, product.variant);
  return (
    <div className={columnClass}>
      <CardImage cardId={card.id} alt="" width={IMAGE_WIDTH} />
      <div className="min-w-0 text-sm">
        <p className="line-clamp-2 break-words font-medium">
          {productName(card)}
        </p>
        <p className="truncate text-muted-foreground">
          {joinParts(
            card.setName || card.setCode,
            card.number && padProductNumber(card.number),
          )}
        </p>
        <p className="truncate text-xs text-muted-foreground">
          {joinParts(
            card.rarity,
            price !== null ? formatMoney(price) : "No market price",
          )}
        </p>
        <div className="mt-1 flex flex-wrap gap-1">
          <ConfidenceBadge match={match} />
          {picked ? <Badge tone="outline">Picked</Badge> : null}
          {variantWarning(product, card) ? (
            <Badge tone="warning">
              <TriangleAlert aria-hidden className="size-3" />
              Variant
            </Badge>
          ) : null}
          {card.productType !== product.kind ? (
            <Badge tone="warning">
              {kindLabel(card.productType)}, not{" "}
              {kindLabel(product.kind).toLowerCase()}
            </Badge>
          ) : null}
        </div>
      </div>
    </div>
  );
}

const actionClass = cn(
  "flex min-h-11 min-w-0 items-center justify-center gap-1.5 rounded-md border px-1 text-sm font-medium transition-colors duration-base motion-reduce:transition-none",
  "hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50",
  "lg:h-8 lg:min-h-0 lg:justify-start lg:whitespace-nowrap lg:px-2 lg:text-[13px] coarse:lg:h-11 [&_svg]:size-5 lg:[&_svg]:size-4 [&_svg]:shrink-0",
);
const primaryClass =
  "border-transparent bg-primary text-primary-foreground hover:bg-primary/90 lg:justify-center";

type RowProps = {
  product: Product;
  stock: number | undefined;
  picked: Card | undefined;
  cached: ScoredCard[] | undefined;
  status: LinkRowStatus | undefined;
  linking: boolean;
  selected: boolean;
  disabled: boolean;
  /** Products that can no longer be linked (linked elsewhere, archived, merged or deleted), with the reason. */
  unavailable: string | undefined;
  /** False until the product's current state is checked, so no lookup is spent on a product that changed. */
  checked: boolean;
  onMatches: (productId: string, matches: ScoredCard[]) => void;
  onSelect: (checked: boolean) => void;
  onLink: (card: Card) => void;
  onChange: (alternatives: ScoredCard[]) => void;
  onSkip: () => void;
  onExclude: () => void;
  onUndo: () => void;
};

function LinkRowMatchPreview({
  product,
  match,
  picked,
  waiting,
  isError,
  error,
  paused,
  onRetry,
}: {
  product: Product;
  match: ScoredCard | null;
  picked: boolean;
  waiting: boolean;
  isError: boolean;
  error: unknown;
  paused: boolean;
  onRetry: () => void;
}) {
  if (match) {
    return <MatchColumn product={product} match={match} picked={picked} />;
  }
  if (waiting) {
    return (
      <>
        <MatchSkeleton />
        <span className="sr-only">Finding a match…</span>
      </>
    );
  }
  if (isError) {
    return (
      <div className={cn(columnClass, "text-sm")}>
        <Thumb
          kind={product.kind}
          icon={<TriangleAlert className="size-5" />}
        />
        <div className="min-w-0">
          <p className="text-destructive">{pokewalletErrorMessage(error)}</p>
          <Button
            size="sm"
            variant="outline"
            className="mt-1"
            onClick={onRetry}
          >
            <RotateCcw aria-hidden />
            Retry lookup
          </Button>
        </div>
      </div>
    );
  }
  return (
    <div className={cn(columnClass, "text-sm")}>
      <Thumb kind={product.kind} icon={<Search className="size-5" />} />
      <div className="min-w-0">
        <p className="font-medium">No match found</p>
        <p className="text-muted-foreground">
          {paused
            ? "Lookup paused."
            : `No ${kindLabel(product.kind).toLowerCase()} came back from PokeWallet. Use Search.`}
        </p>
      </div>
    </div>
  );
}

function resolveRowStatusDisplay(args: {
  product: Product;
  linking: boolean;
  unavailable: string | undefined;
  status: LinkRowStatus | undefined;
  match: ScoredCard | null;
  picked: boolean;
}): { text: ReactNode; tone: string } {
  const { product, linking, unavailable, status, match, picked } = args;
  if (linking) return { text: "Linking…", tone: "text-muted-foreground" };
  if (unavailable && status?.state !== "linked") {
    return { text: unavailable, tone: "text-muted-foreground" };
  }
  if (status?.state === "linked") {
    return {
      tone: "text-buy",
      text: status.message ? (
        <>
          {status.message}{" "}
          <Link
            to={`/catalog/${product.id}`}
            className="underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            Undo from the product’s history
          </Link>
        </>
      ) : (
        "Linked. Name, set, number and rarity saved from PokeWallet."
      ),
    };
  }
  if (status?.state === "failed") {
    return { text: status.message, tone: "text-destructive" };
  }
  if (status?.state === "skipped") {
    return {
      text: "Skipped for this session.",
      tone: "text-muted-foreground",
    };
  }
  if (status?.state === "excluded") {
    return {
      text: "Marked as not on PokeWallet. It won’t be suggested again.",
      tone: "text-muted-foreground",
    };
  }
  const warning = match ? variantWarning(product, match.card) : null;
  if (warning) return { text: warning, tone: "text-warning" };
  if (match?.confidence === "low") {
    return {
      text: "Low confidence. Check the match before linking.",
      tone: "text-warning",
    };
  }
  const blocker =
    match && !picked ? bulkSelectBlocker(product, match.card) : null;
  if (blocker) {
    return {
      text: `Not in “Select confident”: ${blocker}. Check the match before linking.`,
      tone: "text-warning",
    };
  }
  return { text: null, tone: "text-muted-foreground" };
}

function LinkRowActions({
  product,
  match,
  status,
  unavailable,
  linked,
  parked,
  linking,
  busy,
  ranked,
  onLink,
  onChange,
  onSkip,
  onExclude,
  onUndo,
}: {
  product: Product;
  match: ScoredCard | null;
  status: LinkRowStatus | undefined;
  unavailable: string | undefined;
  linked: boolean;
  parked: boolean;
  linking: boolean;
  busy: boolean;
  ranked: ScoredCard[];
  onLink: (card: Card) => void;
  onChange: (alternatives: ScoredCard[]) => void;
  onSkip: () => void;
  onExclude: () => void;
  onUndo: () => void;
}) {
  const name = product.displayName;
  if (unavailable && !linked) {
    return (
      <Link
        to={`/catalog/${product.id}`}
        className={cn(
          actionClass,
          "col-span-full lg:col-span-2 lg:justify-center",
        )}
        aria-label={`Open ${name}`}
      >
        <TriangleAlert aria-hidden />
        <span>Unavailable · Open product</span>
      </Link>
    );
  }
  if (linked) {
    return (
      <Link
        to={`/catalog/${product.id}`}
        className={cn(
          actionClass,
          "col-span-full lg:col-span-2 lg:justify-center",
        )}
        aria-label={`Open ${name}`}
      >
        <Check aria-hidden />
        <span>Linked · Open product</span>
      </Link>
    );
  }
  if (parked) {
    return (
      <button
        type="button"
        className={cn(
          actionClass,
          "col-span-full lg:col-span-2 lg:justify-center",
        )}
        disabled={busy}
        onClick={onUndo}
        aria-label={`Undo for ${name}`}
      >
        <RotateCcw aria-hidden />
        <span>Undo</span>
      </button>
    );
  }
  const linkText = linking
    ? "Linking…"
    : status?.state === "failed"
      ? "Retry"
      : "Link";
  return (
    <>
      <button
        type="button"
        className={cn(actionClass, primaryClass)}
        title={status?.state === "failed" ? "Retry link" : "Link"}
        disabled={!match || busy}
        onClick={() => match && onLink(match.card)}
        aria-label={
          match ? `Link ${name} to ${productName(match.card)}` : `Link ${name}`
        }
      >
        <Check aria-hidden />
        <span className="max-lg:sr-only">{linkText}</span>
      </button>
      <button
        type="button"
        className={actionClass}
        title="Search for a different match"
        disabled={busy}
        onClick={() => onChange(ranked)}
        aria-label={`Search for a different match for ${name}`}
      >
        <Search aria-hidden />
        <span className="max-lg:sr-only">Search</span>
      </button>
      <button
        type="button"
        className={actionClass}
        title="Skip"
        disabled={busy}
        onClick={onSkip}
        aria-label={`Skip ${name}`}
      >
        <EyeOff aria-hidden />
        <span className="max-lg:sr-only">Skip</span>
      </button>
      <button
        type="button"
        className={actionClass}
        title="Not on PokeWallet"
        disabled={busy}
        onClick={onExclude}
        aria-label={`Mark ${name} as not on PokeWallet`}
      >
        <Ban aria-hidden />
        <span className="max-lg:sr-only">Not on PokeWallet</span>
      </button>
    </>
  );
}

function resolveRowMatch(
  product: Product,
  picked: Card | undefined,
  ranked: ScoredCard[],
): ScoredCard | null {
  if (!picked) return ranked[0] ?? null;
  const score = scoreCard(product, picked);
  return { card: picked, score, confidence: confidenceFor(score) };
}

function LinkRow({
  product,
  stock,
  picked,
  cached,
  status,
  unavailable,
  checked,
  linking,
  selected,
  disabled,
  onMatches,
  onSelect,
  onLink,
  onChange,
  onSkip,
  onExclude,
  onUndo,
}: RowProps) {
  const [ref, inView] = useInView<HTMLLIElement>();
  const parked = status?.state === "skipped" || status?.state === "excluded";
  const linked = status?.state === "linked";
  const canLookup =
    inView && checked && !(cached || parked || linked || unavailable);
  const lookup = useQuery({
    queryKey: ["pokewallet", "match", product.id, matchQuery(product)],
    queryFn: ({ signal }) => lookUpMatches(product, signal),
    enabled: canLookup,
    staleTime: Infinity,
    gcTime: Infinity,
    retry: false,
  });
  const storedFor = useRef<ScoredCard[] | null>(null);
  useEffect(() => {
    if (!lookup.data || cached || storedFor.current === lookup.data) return;
    storedFor.current = lookup.data;
    onMatches(product.id, lookup.data);
  }, [lookup.data, cached, onMatches, product.id]);
  const ranked = cached ?? lookup.data ?? [];
  const match = resolveRowMatch(product, picked, ranked);
  const busy = disabled || linking;
  const name = product.displayName;
  const waiting = !(
    match ||
    cached ||
    lookup.isError ||
    lookup.isSuccess ||
    parked ||
    linked ||
    unavailable
  );
  const statusDisplay = resolveRowStatusDisplay({
    product,
    linking,
    unavailable,
    status,
    match,
    picked: !!picked,
  });
  const canSelectRow =
    Boolean(match) &&
    (!status || status.state === "failed") &&
    !(unavailable || busy);
  const dimmed = parked || Boolean(unavailable && !linked);

  return (
    <li
      ref={ref}
      aria-label={name}
      data-product-id={product.id}
      className={cn(
        "rounded-lg border bg-card p-3 transition-[background-color,border-color,opacity] duration-base motion-reduce:transition-none lg:py-2.5",
        linked && "border-buy/40 bg-buy-soft/40",
        status?.state === "failed" && "border-destructive/40",
        dimmed && "opacity-60 focus-within:opacity-100",
      )}
    >
      <div className="grid grid-cols-[auto_minmax(0,1fr)_20px_minmax(0,1fr)] items-start gap-2 sm:grid-cols-[auto_minmax(0,1fr)_24px_minmax(0,1fr)] sm:gap-3 lg:grid-cols-[auto_minmax(0,1fr)_24px_minmax(0,1fr)_20.5rem] lg:items-center lg:gap-y-1.5">
        <Checkbox
          className="mt-1 lg:self-start"
          aria-label={`Select ${name}`}
          disabled={!canSelectRow}
          checked={selected}
          onCheckedChange={(checked) => onSelect(checked === true)}
        />
        <SourceColumn product={product} stock={stock} />
        <ArrowRight
          aria-hidden
          className="mt-6 size-5 shrink-0 text-muted-foreground lg:mt-0"
        />
        <div className="min-w-0">
          <span className="sr-only">Will be saved as: </span>
          <LinkRowMatchPreview
            product={product}
            match={match}
            picked={!!picked}
            waiting={waiting}
            isError={lookup.isError}
            error={lookup.error}
            paused={Boolean(parked || unavailable)}
            onRetry={() => void lookup.refetch()}
          />
        </div>
        <p
          aria-live="polite"
          className={cn(
            "col-span-full min-h-5 text-sm lg:col-start-2 lg:col-end-5 lg:row-start-2",
            statusDisplay.tone,
          )}
        >
          {statusDisplay.text}
        </p>
        <fieldset
          aria-label={`Actions for ${name}`}
          className="col-span-full m-0 grid grid-cols-4 gap-1.5 border-0 p-0 lg:col-span-1 lg:col-start-5 lg:row-start-1 lg:grid-cols-2"
        >
          <LinkRowActions
            product={product}
            match={match}
            status={status}
            unavailable={unavailable}
            linked={linked}
            parked={parked}
            linking={linking}
            busy={busy}
            ranked={ranked}
            onLink={onLink}
            onChange={onChange}
            onSkip={onSkip}
            onExclude={onExclude}
            onUndo={onUndo}
          />
        </fieldset>
      </div>
    </li>
  );
}

function ChangeMatchDialog({
  product,
  alternatives,
  onPick,
  onClose,
}: {
  product: Product | null;
  alternatives: ScoredCard[];
  onPick: (card: Card) => void;
  onClose: () => void;
}) {
  return (
    <Dialog
      open={!!product}
      onOpenChange={(open) => (open ? undefined : onClose())}
    >
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>Choose a PokeWallet match</DialogTitle>
          <DialogDescription>
            {product?.displayName}: pick the matching card or sealed product.
            Nothing is linked until you press Link.
          </DialogDescription>
        </DialogHeader>
        {alternatives.length ? (
          <section
            aria-labelledby="match-alternatives"
            className="flex flex-col gap-1"
          >
            <h3 id="match-alternatives" className="text-sm font-medium">
              Other {kindLabel(product?.kind ?? "card").toLowerCase()} results
            </h3>
            <ul className="max-h-60 overflow-y-auto">
              {alternatives.map((item) => (
                <li key={item.card.id}>
                  <button
                    type="button"
                    className="flex min-h-11 w-full items-center gap-3 rounded-md px-2 py-1.5 text-left text-sm hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    onClick={() => onPick(item.card)}
                  >
                    <CardImage
                      cardId={item.card.id}
                      alt=""
                      width={32}
                      compact
                    />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-medium">
                        {productName(item.card)}
                      </span>
                      <span className="block truncate text-muted-foreground">
                        {joinParts(
                          item.card.setName || item.card.setCode,
                          item.card.rarity,
                        )}
                      </span>
                    </span>
                    <ConfidenceBadge match={item} />
                  </button>
                </li>
              ))}
            </ul>
          </section>
        ) : null}
        <ProductSearch id="link-match-search" onPickCard={onPick} />
      </DialogContent>
    </Dialog>
  );
}

function unavailableReason(result: {
  error: unknown;
  data: Product | undefined;
}): string | undefined {
  if (result.error instanceof ApiRequestError && result.error.status === 404) {
    return "This product no longer exists.";
  }
  if (result.data?.mergedIntoId) {
    return "Merged into another product since this list was made.";
  }
  if (result.data?.archivedAt) return "Archived since this list was made.";
  if (result.data?.pokewalletCardId)
    return "Already linked to PokeWallet elsewhere.";
  return undefined;
}

/**
 * Links the products selected in the catalog to PokeWallet, one row each: catalog product on the left,
 * what it will be saved as on the right. Row order is fixed for the session; rows never move or disappear.
 */
export default function LinkProductsPage() {
  const selectConfidentId = useId();
  const client = useQueryClient();
  const quota = useQuota();
  const navigate = useNavigate();
  const location = useLocation();
  const [session, setSession] = useState<LinkSession | null>(readLinkSession);
  const [selected, setSelected] = useState<Record<string, boolean>>({});
  const [linking, setLinking] = useState<Record<string, boolean>>({});
  const [changing, setChanging] = useState<{
    product: Product;
    alternatives: ScoredCard[];
  } | null>(null);
  const [bulkBusy, setBulkBusy] = useState(false);
  const inFlight = Object.values(linking).some(Boolean);

  const update = useCallback(
    (change: (current: LinkSession) => LinkSession) => {
      setSession((current) => {
        if (!current) return current;
        const next = change(current);
        writeLinkSession(next);
        return next;
      });
    },
    [],
  );
  const setStatus = (id: string, status: LinkRowStatus | null) =>
    update((current) => {
      const next = { ...current.status };
      if (status) next[id] = status;
      else delete next[id];
      return { ...current, status: next };
    });
  const storeMatches = useCallback(
    (id: string, matches: ScoredCard[]) =>
      update((current) => ({
        ...current,
        matches: { ...current.matches, [id]: matches },
      })),
    [update],
  );
  const unselect = (id: string) =>
    setSelected(({ [id]: _removed, ...rest }) => rest);

  // True from "Leave anyway" until the page shows the result, which takes a while when the next page or drawer has to
  // load. Another step in that time is not asked about, because the question would open under the drawer.
  const leaving = useRef(false);
  const blocker = useBlocker(
    ({ currentLocation, nextLocation }) =>
      inFlight &&
      !leaving.current &&
      currentLocation.pathname !== nextLocation.pathname,
  );
  useEffect(() => {
    if (blocker.state === "unblocked") leaving.current = false;
  }, [blocker.state]);
  useEffect(() => {
    if (!inFlight) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [inFlight]);

  const products = session?.products ?? [];
  // The session holds snapshots; re-read each product so rows changed elsewhere (another tab, the detail page)
  // show as unavailable in place. Row order and cached matches are untouched, and no PokeWallet lookup runs.
  const fresh = useQueries({
    queries: products.map((product) => ({
      queryKey: ["link-session", "product", product.id],
      queryFn: ({ signal }: { signal: AbortSignal }) =>
        api("products.get", { params: { id: product.id }, signal }),
      staleTime: 60_000,
      retry: false,
    })),
  });
  const status = session?.status ?? {};
  const matchFor = (product: Product): ScoredCard | null => {
    const picked = session?.picked[product.id];
    if (picked) {
      const score = scoreCard(product, picked);
      return { card: picked, score, confidence: confidenceFor(score) };
    }
    return session?.matches[product.id]?.[0] ?? null;
  };
  const unavailable: Record<string, string> = {};
  products.forEach((product, index) => {
    const result = fresh[index];
    if (
      status[product.id]?.state === "linked" ||
      linking[product.id] ||
      !result
    )
      return;
    const reason = unavailableReason(result);
    if (reason) unavailable[product.id] = reason;
  });
  const open = (product: Product) =>
    !unavailable[product.id] &&
    (!status[product.id] || status[product.id]?.state === "failed");
  const selectedIds = products
    .filter(
      (product) => selected[product.id] && open(product) && matchFor(product),
    )
    .map((product) => product.id);
  const confident = products.filter((product) => {
    const match = matchFor(product);
    return (
      open(product) &&
      match &&
      match.confidence !== "low" &&
      !variantWarning(product, match.card) &&
      // A match the user picked by hand is their decision.
      (session?.picked[product.id] ||
        !bulkSelectBlocker(product, match.card)) &&
      !linking[product.id]
    );
  });
  const counts = Object.values(status).reduce<Record<string, number>>(
    (acc, item) => ({ ...acc, [item.state]: (acc[item.state] ?? 0) + 1 }),
    {},
  );

  const linkOne = async (
    product: Product,
    card: Card,
    prefetched?: Promise<unknown>,
  ) => {
    setLinking((current) => ({ ...current, [product.id]: true }));
    unselect(product.id);
    try {
      const prefetchError = await prefetched;
      if (prefetchError) throw prefetchError;
      const preview = await api("products.link.preview", {
        params: { id: product.id },
        body: { cardId: card.id },
      });
      if (preview.collisionProductIds.length)
        throw new Error(
          "Another product already uses this name. Open the product to resolve it.",
        );
      await api("products.link.confirm", {
        params: { id: product.id },
        body: { cardId: card.id, impactHash: preview.impactHash },
      });
      const merged = preview.mergeProducts.length;
      setStatus(product.id, {
        state: "linked",
        message: merged
          ? `Linked. Merged ${merged} duplicate${merged === 1 ? "" : "s"} into it.`
          : "",
      });
    } catch (error) {
      setStatus(product.id, { state: "failed", message: errorMessage(error) });
    } finally {
      setLinking(({ [product.id]: _done, ...rest }) => rest);
    }
  };
  const refresh = () =>
    Promise.all([
      client.invalidateQueries({ queryKey: ["products"] }),
      client.invalidateQueries({ queryKey: ["inventory"] }),
    ]);

  const linkSelected = async () => {
    setBulkBusy(true);
    try {
      const queue = products.flatMap((product) => {
        const match = selectedIds.includes(product.id)
          ? matchFor(product)
          : null;
        return match ? [{ product, card: match.card }] : [];
      });
      const prefetches = queue.length > 1 ? prefetchCards(queue) : [];
      for (const [index, { product, card }] of queue.entries())
        await linkOne(product, card, prefetches[index]);
      await refresh();
    } finally {
      setBulkBusy(false);
    }
  };

  const setExcluded = async (product: Product, excluded: boolean) => {
    setLinking((current) => ({ ...current, [product.id]: true }));
    try {
      await api("products.exclude", {
        params: { id: product.id },
        body: { excluded },
      });
      setStatus(
        product.id,
        excluded ? { state: "excluded", message: "" } : null,
      );
      unselect(product.id);
      await refresh();
    } catch (error) {
      setStatus(product.id, { state: "failed", message: errorMessage(error) });
    } finally {
      setLinking(({ [product.id]: _done, ...rest }) => rest);
    }
  };

  const back = () => {
    if ((location.state as { fromCatalog?: boolean } | null)?.fromCatalog)
      navigate(-1);
    else
      navigate(session?.returnTo ?? "/catalog", { state: { fromLink: true } });
  };

  const header = (
    <div className="flex flex-col gap-3">
      <div>
        <Button variant="ghost" size="sm" className="-ml-2" onClick={back}>
          <ArrowLeft aria-hidden />
          Back to catalog
        </Button>
      </div>
      <PageHeader
        compactOnMobile
        title="Link to PokeWallet"
        description="Left: the product as it is in your catalog. Right: what it will be saved as (PokeWallet name, set, number and rarity). Nothing changes until you press Link; linked rows are saved right away."
      />
    </div>
  );

  if (!products.length) {
    return (
      <div className="mx-auto flex w-full max-w-screen-2xl flex-col gap-5 px-4 py-6 md:px-6 xl:px-8">
        {header}
        <EmptyState
          title="No products selected."
          body="Select products in the catalog, then choose Link to PokeWallet."
          action={
            <Button asChild>
              <Link to="/catalog?pokewalletLink=unlinked">Select products</Link>
            </Button>
          }
        />
      </div>
    );
  }

  return (
    <div className="mx-auto flex w-full max-w-screen-2xl flex-col gap-4 px-4 py-6 md:px-6 xl:px-8">
      {header}
      <div
        role="toolbar"
        aria-label="Bulk linking"
        className="sticky top-topbar z-10 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border bg-background/95 px-3 py-2 backdrop-blur"
      >
        <label
          htmlFor={selectConfidentId}
          className="flex items-center gap-2 text-sm"
        >
          <Checkbox
            id={selectConfidentId}
            checked={
              confident.length > 0 &&
              confident.every((product) => selected[product.id])
            }
            disabled={!confident.length || bulkBusy}
            onCheckedChange={(checked) =>
              setSelected(
                checked === true
                  ? Object.fromEntries(
                      confident.map((product) => [product.id, true]),
                    )
                  : {},
              )
            }
          />
          Select confident ({confident.length})
        </label>
        <Button
          disabled={!selectedIds.length || bulkBusy}
          onClick={() => void linkSelected()}
        >
          {bulkBusy ? "Linking…" : `Link selected (${selectedIds.length})`}
        </Button>
        <span aria-live="polite" className="text-sm text-muted-foreground">
          {joinParts(
            `${products.length} products`,
            counts.linked ? `${counts.linked} linked` : "",
            counts.failed ? `${counts.failed} failed` : "",
            counts.skipped ? `${counts.skipped} skipped` : "",
            counts.excluded ? `${counts.excluded} not on PokeWallet` : "",
            Object.keys(unavailable).length
              ? `${Object.keys(unavailable).length} unavailable`
              : "",
          )}
        </span>
        <span className="ml-auto text-xs text-muted-foreground">
          {quotaLine(quota)}
        </span>
      </div>
      <div
        aria-hidden
        className="hidden grid-cols-[auto_minmax(0,1fr)_24px_minmax(0,1fr)_20.5rem] gap-3 px-3 text-xs font-medium uppercase tracking-wide text-muted-foreground lg:grid"
      >
        <span className="w-4" />
        <span>In catalog</span>
        <span />
        <span>Will be saved as</span>
        <span>Actions</span>
      </div>
      <ul aria-label="Products to link" className="flex flex-col gap-3">
        {products.map((product, index) => (
          <LinkRow
            key={product.id}
            product={product}
            stock={session?.stock[product.id]}
            picked={session?.picked[product.id]}
            cached={session?.matches[product.id]}
            status={status[product.id]}
            unavailable={unavailable[product.id]}
            checked={fresh[index]?.isPending === false}
            linking={!!linking[product.id]}
            selected={!!selected[product.id]}
            disabled={bulkBusy}
            onMatches={storeMatches}
            onSelect={(checked) =>
              setSelected((current) => ({ ...current, [product.id]: checked }))
            }
            onLink={(card) => void linkOne(product, card).then(refresh)}
            onChange={(alternatives) => setChanging({ product, alternatives })}
            onSkip={() => {
              setStatus(product.id, { state: "skipped", message: "" });
              unselect(product.id);
            }}
            onExclude={() => void setExcluded(product, true)}
            onUndo={() =>
              status[product.id]?.state === "excluded"
                ? void setExcluded(product, false)
                : setStatus(product.id, null)
            }
          />
        ))}
      </ul>
      <ChangeMatchDialog
        product={changing?.product ?? null}
        alternatives={changing?.alternatives ?? []}
        onClose={() => setChanging(null)}
        onPick={(card) => {
          if (!changing) return;
          const id = changing.product.id;
          update((current) => ({
            ...current,
            picked: { ...current.picked, [id]: card },
          }));
          if (status[id]?.state === "failed") setStatus(id, null);
          unselect(id);
          setChanging(null);
        }}
      />
      <ConfirmDialog
        open={blocker.state === "blocked"}
        onOpenChange={(isOpen) => {
          // "Leave anyway" closes the dialog too, before a step back has left the page. A reset then would block it again.
          if (!(isOpen || leaving.current)) blocker.reset?.();
        }}
        title="A link is still saving"
        description="Leave now and it still finishes on the server, but you won't see its result here. Rows already linked stay linked."
        confirmLabel="Leave anyway"
        cancelLabel="Stay"
        onConfirm={() => {
          if (leaving.current) return;
          leaving.current = true;
          blocker.proceed?.();
        }}
      />
    </div>
  );
}
