import type { Card as PokewalletCard, Product } from "@hobbystall/shared";
import { priceAsOfLine } from "@hobbystall/shared";
import {
  type UseQueryResult,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { ArrowLeft } from "lucide-react";
import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { useAuth } from "@/components/auth/auth-provider";
import { CardImage } from "@/components/card-image";
import { Money, PercentText, Qty } from "@/components/money";
import { PriceBlock } from "@/components/pricing/price-block";
import { PriceExplainerPopover } from "@/components/pricing/price-explainer-popover";
import { EmptyState, ErrorState, StatusLine } from "@/components/states";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { toast } from "@/components/ui/toast";
import { api } from "@/lib/api-client";
import { errorMessage, pokewalletErrorMessage } from "@/lib/errors";
import {
  checkPriceHref,
  newConversionHref,
  newTransactionHref,
  useOpenDrawer,
} from "@/lib/navigation";
import { pushRecent } from "@/lib/recent";
import { cn } from "@/lib/utils";
import { LinkPokewalletDialog } from "./link-pokewallet-dialog";
import { mergeHistoryFor } from "./merge-history";

const KIND_LABEL = {
  buy: "Buy",
  sell: "Sell",
  convert_in: "Convert in",
  convert_out: "Convert out",
} as const;
const KIND_TONE = {
  buy: "buy",
  sell: "sell",
  convert_in: "convert",
  convert_out: "convert",
} as const;

type InventoryDetailData = Awaited<ReturnType<typeof api<"inventory.get">>>;

function ProductLinkAction({ product }: { product: Product }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button
        className="border border-[#8c6215] bg-[#f2c14e] text-[#1b1f4e] hover:bg-[#ffd16a]"
        onClick={() => setOpen(true)}
      >
        {product.pokewalletCardId
          ? "Re-link to PokeWallet"
          : "Link to PokeWallet"}
      </Button>
      <LinkPokewalletDialog
        product={open ? product : null}
        onClose={() => setOpen(false)}
      />
    </>
  );
}

function ProductHeader({
  id,
  name,
  setName,
  cardNumber,
  cardId,
  kind,
  marketPrice,
  marketAt,
  product,
  linkableProduct,
  canEdit,
  isAdmin,
  exclusionPending,
  onToggleExclusion,
  onOpenDrawer,
}: {
  id: string;
  name: string;
  setName: string | null | undefined;
  cardNumber: string | null | undefined;
  cardId: string | null;
  kind: string | undefined;
  marketPrice: number | null;
  marketAt: string | null;
  product: Product | undefined;
  linkableProduct: Product | null;
  canEdit: boolean;
  isAdmin: boolean;
  exclusionPending: boolean;
  onToggleExclusion: (excluded: boolean) => void;
  onOpenDrawer: (href: string) => void;
}) {
  return (
    <div className="flex flex-col gap-6 md:flex-row">
      <CardImage cardId={cardId} alt={name} width={192} className="w-48" />
      <div className="flex min-w-0 flex-1 flex-col gap-3">
        <h1 className="text-2xl font-semibold tracking-tight">{name}</h1>
        <p className="text-base text-muted-foreground">
          {[setName, cardNumber].filter(Boolean).join(" · ")}
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <Badge>{kind === "sealed" ? "Sealed" : "Card"}</Badge>
          <Badge tone={cardId ? "buy" : "outline"}>
            {cardId ? "Linked" : "Not linked"}
          </Badge>
          {product?.pokewalletExcludedAt ? (
            <Badge tone="outline">Not on PokeWallet</Badge>
          ) : null}
        </div>
        <p className="text-base">
          Last market price{" "}
          <Money value={marketPrice} className="font-semibold" />
          {priceAsOfLine(marketAt) ? (
            <span className="ml-2 text-sm text-muted-foreground">
              {priceAsOfLine(marketAt)}
            </span>
          ) : null}
        </p>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" asChild>
            <Link to={checkPriceHref(name)}>Check price</Link>
          </Button>
          {linkableProduct ? (
            <ProductLinkAction product={linkableProduct} />
          ) : null}
          {canEdit ? (
            <>
              <Button
                variant="buy"
                onClick={() =>
                  onOpenDrawer(
                    newTransactionHref({ type: "buy", productId: id }),
                  )
                }
              >
                New buy
              </Button>
              <Button
                variant="sell"
                onClick={() =>
                  onOpenDrawer(
                    newTransactionHref({ type: "sell", productId: id }),
                  )
                }
              >
                New sell
              </Button>
              <Button
                variant="outline"
                onClick={() => onOpenDrawer(newConversionHref(id))}
              >
                Convert from this
              </Button>
            </>
          ) : null}
          {isAdmin && product ? (
            <Button
              variant="outline"
              disabled={exclusionPending}
              onClick={() => onToggleExclusion(!product.pokewalletExcludedAt)}
            >
              {product.pokewalletExcludedAt
                ? "Clear PokeWallet exclusion"
                : "Not on PokeWallet"}
            </Button>
          ) : null}
        </div>
      </div>
    </div>
  );
}

function ProductStockCard({ row }: { row: InventoryDetailData["row"] | null }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Stock</CardTitle>
      </CardHeader>
      <CardContent>
        {row ? (
          <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-base">
            <dt className="text-muted-foreground">In stock</dt>
            <dd className="text-right font-semibold">
              <Qty value={row.inStock} />
            </dd>
            <dt className="text-muted-foreground">Avg buy cost</dt>
            <dd className="text-right">
              <Money value={row.avgBuyCost} />
            </dd>
            <dt className="text-muted-foreground">Cost basis</dt>
            <dd className="text-right">
              <Money value={row.inventoryValue} />
            </dd>
            <dt className="text-muted-foreground">Value at market</dt>
            <dd className="text-right">
              <Money value={row.marketValue} />
            </dd>
            <dt className="text-muted-foreground">Sold</dt>
            <dd className="text-right">
              <Qty value={row.sellQty} />
            </dd>
            <dt className="text-muted-foreground">Realized profit</dt>
            <dd className="text-right">
              <Money value={row.totalProfit} signed />
            </dd>
            <dt className="text-muted-foreground">Margin</dt>
            <dd className="text-right">
              <PercentText value={row.profitMargin} digits={2} signed />
            </dd>
          </dl>
        ) : (
          <p className="text-base text-muted-foreground">No movements yet.</p>
        )}
      </CardContent>
    </Card>
  );
}

function ProductPricesBody({
  cardId,
  linkableProduct,
  showPrices,
  card,
  onStatus,
}: {
  cardId: string | null;
  linkableProduct: Product | null;
  showPrices: boolean;
  card: UseQueryResult<PokewalletCard>;
  onStatus: (message: string, tone?: "success" | "muted") => void;
}) {
  if (!cardId) {
    return (
      <p className="text-base text-muted-foreground">
        {linkableProduct
          ? "Select Link to PokeWallet above to see TCGplayer prices."
          : "TCGplayer prices are available for products linked to PokeWallet."}
      </p>
    );
  }
  if (!showPrices) {
    return (
      <p className="text-base text-muted-foreground">
        Loading prices uses one PokeWallet request (cached for 15 minutes).
      </p>
    );
  }
  if (card.isPending) {
    return (
      <>
        <p className="text-sm text-muted-foreground">Loading prices…</p>
        <Skeleton className="h-28 w-full" />
      </>
    );
  }
  if (card.error) {
    return (
      <p role="alert" className="text-sm text-destructive">
        {pokewalletErrorMessage(card.error)}
      </p>
    );
  }
  if (!card.data.tcgplayer?.prices.length) {
    return (
      <p className="text-sm text-muted-foreground">No TCGplayer prices.</p>
    );
  }
  return (
    <div className="grid gap-2 md:grid-cols-2">
      {card.data.tcgplayer.prices.map((p) => (
        <PriceBlock
          key={p.variant}
          card={card.data}
          price={p}
          onStatus={onStatus}
        />
      ))}
    </div>
  );
}

function ProductLedgerCard({
  movements,
}: {
  movements: InventoryDetailData["movements"];
}) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Ledger</CardTitle>
      </CardHeader>
      <div className="relative overflow-x-auto">
        <table className="w-full min-w-[560px] border-separate border-spacing-0 text-sm">
          <thead>
            <tr className="bg-muted text-xs text-muted-foreground">
              <th className="h-9 px-4 text-left font-semibold">Date</th>
              <th className="px-4 text-left font-semibold">Kind</th>
              <th className="px-4 text-right font-semibold">Qty</th>
              <th className="px-4 text-right font-semibold">Amount</th>
              <th className="px-4 text-right font-semibold">Running stock</th>
            </tr>
          </thead>
          <tbody>
            {movements.map((m, i) => (
              <tr key={m.refId + i} className="h-10 border-b">
                <td className="tabular border-b px-4">{m.date}</td>
                <td className="border-b px-4">
                  <Badge tone={KIND_TONE[m.kind]}>{KIND_LABEL[m.kind]}</Badge>
                </td>
                <td
                  className={cn(
                    "tabular border-b px-4 text-right",
                    m.qtyDelta < 0 && "text-loss",
                  )}
                >
                  {m.qtyDelta > 0 ? (
                    `+${m.qtyDelta}`
                  ) : (
                    <Qty value={m.qtyDelta} />
                  )}
                </td>
                <td className="border-b px-4 text-right">
                  <Money value={m.amount} />
                </td>
                <td className="border-b px-4 text-right font-medium">
                  <Qty value={m.runningStock} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {!movements.length ? (
          <p className="p-4 text-base text-muted-foreground">
            No transactions or conversions touch this product yet.
          </p>
        ) : null}
      </div>
    </Card>
  );
}

function ProductMergeHistoryCard({
  mergeRows,
  nameOf,
  undoPending,
  onUndo,
}: {
  mergeRows: ReturnType<typeof mergeHistoryFor>;
  nameOf: (id: string) => string;
  undoPending: boolean;
  onUndo: (mergeId: string) => void;
}) {
  if (!mergeRows.length) return null;
  return (
    <Card>
      <CardHeader>
        <CardTitle>Product link and merge history</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        {mergeRows.map((merge) => {
          const isMerge = merge.sourceProductIds.length > 0;
          const label = isMerge
            ? `${merge.sourceProductIds.map(nameOf).join(", ")} → ${nameOf(merge.targetProductId)}`
            : "PokeWallet link";
          return (
            <div
              key={merge.id}
              className="flex flex-wrap items-center justify-between gap-3 border-b pb-3 text-sm last:border-0"
            >
              <span>
                {label} · {new Date(merge.createdAt).toLocaleString()}
                {merge.undone ? " · Undone" : ""}
              </span>
              {!merge.undone ? (
                <Button
                  size="sm"
                  variant="outline"
                  disabled={!merge.undoAvailable || undoPending}
                  title={
                    merge.undoAvailable
                      ? undefined
                      : "Undo related changes newest first."
                  }
                  onClick={() => onUndo(merge.id)}
                >
                  {isMerge ? "Undo merge" : "Undo PokeWallet link"}
                </Button>
              ) : null}
            </div>
          );
        })}
      </CardContent>
    </Card>
  );
}

export default function ProductDetailPage() {
  const { id = "" } = useParams();
  return <ProductDetail key={id} id={id} />;
}

function resolveProductMeta(
  product: Product | undefined,
  row: InventoryDetailData["row"] | null,
) {
  return {
    name: product?.displayName ?? row?.name ?? "",
    setName: product
      ? (product.setName ?? product.category)
      : (row?.setName ?? row?.category),
    cardNumber: product ? product.cardNumber : row?.cardNumber,
    cardId: product
      ? product.pokewalletCardId
      : (row?.pokewalletCardId ?? null),
    marketPrice: product ? product.marketPrice : (row?.marketPrice ?? null),
    marketAt: product ? product.marketPriceAt : (row?.marketPriceAt ?? null),
  };
}

function ProductDetailFallback({
  isPending,
  detailError,
  productError,
  hasRowOrCached,
  hasData,
  onRetryDetail,
  onRetryProduct,
}: {
  isPending: boolean;
  detailError: unknown;
  productError: unknown;
  hasRowOrCached: boolean;
  hasData: boolean;
  onRetryDetail: () => void;
  onRetryProduct: () => void;
}) {
  if (isPending) {
    return (
      <div
        className="mx-auto flex max-w-screen-2xl flex-col gap-4 px-4 py-6 md:px-6 xl:px-8"
        aria-busy="true"
      >
        <Skeleton className="h-8 w-72" />
        <div className="flex gap-4">
          <Skeleton className="aspect-card w-48" />
          <Skeleton className="h-40 flex-1" />
        </div>
      </div>
    );
  }
  if (detailError) {
    return (
      <ErrorState
        title="Couldn't load this product."
        body={errorMessage(detailError)}
        onRetry={onRetryDetail}
      />
    );
  }
  if (productError && !hasRowOrCached) {
    return (
      <ErrorState
        title="Couldn't load this product."
        body={errorMessage(productError)}
        onRetry={onRetryProduct}
      />
    );
  }
  if (!hasData) {
    return (
      <EmptyState
        title="Product not found."
        body="It may have been merged or archived."
      />
    );
  }
  return null;
}

function resolveLinkableProduct(
  canEdit: boolean,
  loadedProduct: Product | null,
): Product | null {
  if (!(canEdit && loadedProduct)) return null;
  if (loadedProduct.archivedAt || loadedProduct.mergedIntoId) return null;
  return loadedProduct;
}

function ProductDetail({ id }: { id: string }) {
  const { can } = useAuth();
  const openDrawer = useOpenDrawer();
  const queryClient = useQueryClient();
  const [showPrices, setShowPrices] = useState(false);
  const [status, setStatus] = useState<{
    message: string;
    tone?: "success" | "muted";
  } | null>(null);
  const detail = useQuery({
    queryKey: ["inventory", "detail", id],
    queryFn: ({ signal }) =>
      api("inventory.get", { params: { productId: id }, signal }),
  });
  const productQuery = useQuery({
    queryKey: ["products", "detail", id],
    queryFn: ({ signal }) => api("products.get", { params: { id }, signal }),
  });
  const cached = queryClient
    .getQueriesData<{ data: Product[] }>({ queryKey: ["products", "list"] })
    .flatMap(([, d]) => d?.data ?? [])
    .find((p) => p.id === id);
  const product = productQuery.data ?? cached;
  const loadedProduct = productQuery.isSuccess ? productQuery.data : null;
  const canEdit = can("editor");
  const isAdmin = can("admin");
  const linkableProduct = resolveLinkableProduct(canEdit, loadedProduct);
  const row = detail.data?.row ?? null;
  const meta = resolveProductMeta(product, row);
  const merges = useQuery({
    queryKey: ["products", "merges"],
    queryFn: ({ signal }) => api("products.merges", { signal }),
    enabled: isAdmin,
  });
  const archived = useQuery({
    queryKey: ["products", "archived"],
    queryFn: ({ signal }) =>
      api("products.list", {
        query: { includeArchived: "true", page: 1, pageSize: 200 },
        signal,
      }),
    enabled: isAdmin,
  });
  const changeExclusion = useMutation({
    mutationFn: (excluded: boolean) =>
      api("products.exclude", { params: { id }, body: { excluded } }),
    onSuccess: (updated) => {
      queryClient.setQueryData(["products", "detail", id], updated);
      void queryClient.invalidateQueries({ queryKey: ["products"] });
      toast({
        title: updated.pokewalletExcludedAt
          ? "Excluded from PokeWallet review."
          : "Returned to PokeWallet review.",
      });
    },
    onError: (error) => toast({ title: errorMessage(error), tone: "error" }),
  });
  const undo = useMutation({
    mutationFn: (mergeId: string) =>
      api("products.merge.undo", { params: { id: mergeId } }),
    onSuccess: (change) => {
      void queryClient.invalidateQueries({ queryKey: ["products"] });
      void queryClient.invalidateQueries({ queryKey: ["inventory"] });
      void merges.refetch();
      toast({
        title: change.sourceProductId
          ? "Product merge undone."
          : "PokeWallet link undone.",
      });
    },
    onError: (error) => toast({ title: errorMessage(error), tone: "error" }),
  });
  const mergeRows = mergeHistoryFor(merges.data ?? [], id);
  const productById = new Map(
    (archived.data ?? []).map((item) => [item.id, item]),
  );
  const nameOf = (productId: string) =>
    productById.get(productId)?.displayName ?? productId;

  useEffect(() => {
    if (meta.name)
      pushRecent({ kind: "product", label: meta.name, href: `/catalog/${id}` });
  }, [meta.name, id]);

  const card = useQuery({
    queryKey: ["pokewallet", "card", meta.cardId, ""],
    queryFn: ({ signal }) =>
      api("pokewallet.card", { params: { id: meta.cardId! }, signal }),
    enabled: showPrices && !!meta.cardId,
    staleTime: 15 * 60_000,
    retry: false,
  });

  const fallback = ProductDetailFallback({
    isPending: detail.isPending || productQuery.isPending,
    detailError: detail.error,
    productError: productQuery.error,
    hasRowOrCached: Boolean(row || cached),
    hasData: Boolean(row || product),
    onRetryDetail: () => void detail.refetch(),
    onRetryProduct: () => void productQuery.refetch(),
  });
  if (fallback) return fallback;

  return (
    <div className="mx-auto flex max-w-screen-2xl flex-col gap-6 px-4 py-6 md:px-6 xl:px-8">
      <Link
        to="/catalog"
        className="inline-flex items-center gap-1 self-start text-sm text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <ArrowLeft className="size-4" aria-hidden /> Catalog
      </Link>
      <ProductHeader
        id={id}
        name={meta.name}
        setName={meta.setName}
        cardNumber={meta.cardNumber}
        cardId={meta.cardId}
        kind={product?.kind ?? row?.kind}
        marketPrice={meta.marketPrice}
        marketAt={meta.marketAt}
        product={product}
        linkableProduct={linkableProduct}
        canEdit={canEdit}
        isAdmin={isAdmin}
        exclusionPending={changeExclusion.isPending}
        onToggleExclusion={(excluded) => changeExclusion.mutate(excluded)}
        onOpenDrawer={openDrawer}
      />

      <div className="grid gap-4 lg:grid-cols-3 [&>*]:min-w-0">
        <ProductStockCard row={row} />
        <Card className="lg:col-span-2">
          <CardHeader>
            <div className="flex items-center gap-2">
              <CardTitle>TCGplayer prices (USD)</CardTitle>
              <PriceExplainerPopover />
            </div>
            {meta.cardId && !showPrices ? (
              <Button
                variant="outline"
                size="sm"
                onClick={() => setShowPrices(true)}
              >
                Load prices
              </Button>
            ) : null}
          </CardHeader>
          <CardContent className="flex flex-col gap-2">
            <ProductPricesBody
              cardId={meta.cardId}
              linkableProduct={linkableProduct}
              showPrices={showPrices}
              card={card}
              onStatus={(message, tone) => setStatus({ message, tone })}
            />
            <StatusLine tone={status?.tone}>{status?.message}</StatusLine>
          </CardContent>
        </Card>
      </div>

      <ProductLedgerCard movements={detail.data?.movements ?? []} />
      {isAdmin ? (
        <ProductMergeHistoryCard
          mergeRows={mergeRows}
          nameOf={nameOf}
          undoPending={undo.isPending}
          onUndo={(mergeId) => undo.mutate(mergeId)}
        />
      ) : null}
    </div>
  );
}
