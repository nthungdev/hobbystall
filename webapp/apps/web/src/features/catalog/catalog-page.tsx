import {
  formatPriceDate,
  type Product,
  type UpdateProductRequest,
  VARIANTS,
} from "@hobbystall/shared";
import {
  keepPreviousData,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { Ellipsis, Library, TriangleAlert } from "lucide-react";
import {
  type MouseEvent,
  type RefObject,
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { useAuth } from "@/components/auth/auth-provider";
import { CardImage } from "@/components/card-image";
import { Money } from "@/components/money";
import { EmptyState, ErrorState, PageHeader } from "@/components/states";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { SearchBox } from "@/components/ui/search-box";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { Skeleton } from "@/components/ui/skeleton";
import { toast } from "@/components/ui/toast";
import { useIsMdUp } from "@/hooks/use-media-query";
import { api, apiEnvelope } from "@/lib/api-client";
import { errorMessage } from "@/lib/errors";
import {
  checkPriceHref,
  newTransactionHref,
  useOpenDrawer,
} from "@/lib/navigation";
import { useUrlState } from "@/lib/url-state";
import { cn } from "@/lib/utils";
import { CatalogSelectionBar } from "./catalog-selection-bar";
import { LinkPokewalletDialog } from "./link-pokewallet-dialog";
import {
  CONFIRM_LINK_SELECTION,
  isLinkable,
  lookupEstimate,
  readLinkSession,
  type SavedCatalogSelection,
  saveCatalogSelection,
  startLinkSession,
  summarizeLinkSelection,
  takeCatalogSelection,
} from "./link-session";
import { MergeProductsDialog } from "./merge-products-dialog";
import { MIN_MERGE_PRODUCTS, mergeBlockReason } from "./merge-selection";

const SCROLL_KEY = "catalog.scroll";

const th =
  "h-10 whitespace-nowrap border-b bg-muted px-3 text-left text-xs font-semibold text-muted-foreground";
const td = "h-12 whitespace-nowrap border-b px-3 text-sm";
const PAGE_SIZE = 50;
const NEW_FOR_MS = 7 * 86_400_000;
type CatalogChange = {
  products: Product[];
  label: string;
  patch: UpdateProductRequest;
};
type CatalogFailure = { id: string; name: string; reason: string };

function readInitialPendingRestore(
  locationKey: string,
  locationSearch: string,
  locationState: unknown,
): SavedCatalogSelection | null {
  const saved = takeCatalogSelection();
  // Same history entry (Back) or the linking page's fallback link; a fresh visit to the same URL does not restore.
  const returning =
    saved?.key === locationKey ||
    (locationState as { fromLink?: boolean } | null)?.fromLink;
  return saved && returning && saved.search === locationSearch ? saved : null;
}

function restoreCatalogScroll(
  search: string,
  scrollEl: HTMLDivElement | null,
): void {
  try {
    const saved = JSON.parse(sessionStorage.getItem(SCROLL_KEY) ?? "null") as {
      search: string;
      top: number;
      windowY: number;
    } | null;
    if (!saved || saved.search !== search) return;
    sessionStorage.removeItem(SCROLL_KEY);
    if (scrollEl) scrollEl.scrollTop = saved.top;
    window.scrollTo(0, saved.windowY);
  } catch {
    // Storage unavailable: start at the top.
  }
}

function saveCatalogScroll(
  search: string,
  scrollEl: HTMLDivElement | null,
): void {
  try {
    sessionStorage.setItem(
      SCROLL_KEY,
      JSON.stringify({
        search,
        top: scrollEl?.scrollTop ?? 0,
        windowY: window.scrollY,
      }),
    );
  } catch {
    // Scroll position is a convenience only.
  }
}

function ThresholdCell({
  product,
  canEdit,
}: {
  product: Product;
  canEdit: boolean;
}) {
  const queryClient = useQueryClient();
  const [value, setValue] = useState(String(product.lowStockThreshold));
  const [error, setError] = useState<string | null>(null);
  // True while the box holds typing that is not submitted, which a list refresh must not replace.
  const typing = useRef(false);
  const showSaved = useCallback(() => {
    if (!typing.current) setValue(String(product.lowStockThreshold));
  }, [product.lowStockThreshold]);
  useEffect(() => showSaved(), [showSaved]);
  const save = useMutation({
    mutationFn: (n: number) =>
      api("products.update", {
        params: { id: product.id },
        body: { lowStockThreshold: n },
      }),
    onSuccess: () =>
      void queryClient.invalidateQueries({ queryKey: ["products"] }),
    onError: (e) => {
      showSaved();
      toast({ title: errorMessage(e), tone: "error" });
    },
  });
  if (!canEdit)
    return <span className="tabular">{product.lowStockThreshold}</span>;
  const commit = () => {
    const n = Number(value);
    if (!Number.isInteger(n) || n < 0) {
      setError("Low stock threshold must be a whole number of 0 or more.");
      return;
    }
    setError(null);
    typing.current = false;
    if (n !== product.lowStockThreshold) save.mutate(n);
  };
  return (
    <span className="relative inline-block">
      <Input
        aria-label={`Low stock threshold for ${product.displayName}`}
        inputMode="numeric"
        value={value}
        aria-invalid={error ? true : undefined}
        title={error ?? undefined}
        onChange={(e) => {
          typing.current = true;
          setValue(e.target.value);
        }}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === "Enter") commit();
          if (e.key === "Escape") {
            typing.current = false;
            showSaved();
          }
        }}
        className="tabular h-8 w-16 text-right coarse:h-11"
      />
    </span>
  );
}

function CatalogFilterBar({
  q,
  kind,
  pokewalletLink,
  archived,
  onUpdate,
}: {
  q: string;
  kind: "all" | "card" | "sealed";
  pokewalletLink: "all" | "linked" | "unlinked";
  archived: boolean;
  onUpdate: ReturnType<typeof useUrlState>[1];
}) {
  const archivedId = useId();
  return (
    <div
      role="toolbar"
      aria-label="Catalog filters"
      className="flex flex-wrap items-end gap-3 px-4 md:px-6 xl:px-8"
    >
      <Field label="Search" className="min-w-0 flex-1 basis-56">
        <SearchBox
          value={q}
          placeholder="Name, number or set"
          onSearch={(text) =>
            onUpdate({ q: text || null, page: null }, { replace: true })
          }
        />
      </Field>
      <SegmentedControl
        label="Product type"
        value={kind}
        onValueChange={(v) =>
          onUpdate({ kind: v === "all" ? null : v, page: null })
        }
        options={[
          { value: "all", label: "All" },
          { value: "card", label: "Cards" },
          { value: "sealed", label: "Sealed" },
        ]}
      />
      <SegmentedControl
        label="PokeWallet link"
        value={pokewalletLink}
        onValueChange={(value) =>
          onUpdate({
            pokewalletLink: value === "all" ? null : value,
            page: null,
          })
        }
        options={[
          { value: "all", label: "All links" },
          { value: "linked", label: "Linked" },
          { value: "unlinked", label: "Unlinked" },
        ]}
      />
      <label
        htmlFor={archivedId}
        className="flex h-10 items-center gap-2 text-base"
      >
        <Checkbox
          id={archivedId}
          checked={archived}
          onCheckedChange={(v) =>
            onUpdate({ archived: v === true, page: null })
          }
        />
        Show archived
      </label>
    </div>
  );
}

function CatalogRowEditMenuItems({
  product,
  isSelected,
  selectedProducts,
  converting,
  isAdmin,
  attentionPending,
  onNewBuy,
  onChange,
  onAttention,
  onLink,
  onArchive,
}: {
  product: Product;
  isSelected: boolean;
  selectedProducts: Product[];
  converting: boolean;
  isAdmin: boolean;
  attentionPending: boolean;
  onNewBuy: () => void;
  onChange: (change: CatalogChange) => void;
  onAttention: (value: boolean) => void;
  onLink: () => void;
  onArchive: () => void;
}) {
  const targetProducts = isSelected ? selectedProducts : [product];
  return (
    <>
      <DropdownMenuItem onSelect={onNewBuy}>New buy</DropdownMenuItem>
      {(["card", "sealed"] as const).map((type) => (
        <DropdownMenuItem
          key={type}
          disabled={converting}
          onSelect={() =>
            onChange({
              products: targetProducts,
              label: type === "card" ? "Card" : "Sealed",
              patch: { kind: type },
            })
          }
        >
          Change {isSelected ? `${selectedProducts.length} selected to` : "to"}{" "}
          {type === "card" ? "Card" : "Sealed"}
        </DropdownMenuItem>
      ))}
      {VARIANTS.map((variant) => (
        <DropdownMenuItem
          key={variant}
          disabled={converting}
          onSelect={() =>
            onChange({
              products: targetProducts,
              label: variant,
              patch: { variant },
            })
          }
        >
          Change{" "}
          {isSelected
            ? `${selectedProducts.length} selected variant`
            : "variant"}{" "}
          to {variant}
        </DropdownMenuItem>
      ))}
      {!product.needsAttention ? (
        <DropdownMenuItem
          disabled={attentionPending}
          onSelect={() => onAttention(true)}
        >
          Flag for attention
        </DropdownMenuItem>
      ) : isAdmin ? (
        <DropdownMenuItem
          disabled={attentionPending}
          onSelect={() => onAttention(false)}
        >
          Solve attention flag
        </DropdownMenuItem>
      ) : null}
      <DropdownMenuItem onSelect={onLink}>
        {product.pokewalletCardId
          ? "Re-link to PokeWallet"
          : "Link to PokeWallet"}
      </DropdownMenuItem>
      <DropdownMenuItem destructive={!product.archivedAt} onSelect={onArchive}>
        {product.archivedAt ? "Unarchive" : "Archive"}
      </DropdownMenuItem>
    </>
  );
}

function ProductNameCell({
  product,
  canEdit,
}: {
  product: Product;
  canEdit: boolean;
}) {
  return (
    <th
      scope="row"
      className={cn(
        td,
        "sticky z-[1] max-w-80 max-md:max-w-56",
        canEdit ? "left-11" : "left-0",
        "bg-inherit text-left font-medium",
      )}
    >
      <span className="flex min-w-0 items-center gap-2">
        {product.pokewalletCardId ? (
          <CardImage
            cardId={product.pokewalletCardId}
            alt=""
            width={24}
            compact
            className="w-6"
          />
        ) : (
          <span
            aria-hidden
            className="aspect-card w-6 shrink-0 rounded-sm bg-muted"
          />
        )}
        <Link
          to={`/catalog/${product.id}`}
          className="truncate hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          {product.name}
        </Link>
        {product.needsAttention ? (
          <span
            role="img"
            aria-label="Needs attention"
            title="Needs attention"
            className="text-warning"
          >
            <TriangleAlert aria-hidden className="size-4" />
          </span>
        ) : null}
        {Date.now() - Date.parse(product.createdAt) < NEW_FOR_MS ? (
          <Badge tone="primary">New</Badge>
        ) : null}
        {product.archivedAt ? <Badge tone="outline">Archived</Badge> : null}
      </span>
    </th>
  );
}

function CatalogProductRow({
  product,
  canEdit,
  isAdmin,
  isSelected,
  selectedProducts,
  converting,
  isPlaceholderData,
  stock,
  stockLoading,
  contextOpen,
  attentionPending,
  onContextOpenChange,
  onRowCheckboxClick,
  onToggle,
  onNavigate,
  onNewBuy,
  onChange,
  onAttention,
  onLink,
  onArchive,
}: {
  product: Product;
  canEdit: boolean;
  isAdmin: boolean;
  isSelected: boolean;
  selectedProducts: Product[];
  converting: boolean;
  isPlaceholderData: boolean;
  stock: number | undefined;
  stockLoading: boolean;
  contextOpen: boolean;
  attentionPending: boolean;
  onContextOpenChange: (open: boolean) => void;
  onRowCheckboxClick: (event: MouseEvent<HTMLButtonElement>) => void;
  onToggle: (checked: boolean) => void;
  onNavigate: (to: string) => void;
  onNewBuy: () => void;
  onChange: (change: CatalogChange) => void;
  onAttention: (value: boolean) => void;
  onLink: () => void;
  onArchive: () => void;
}) {
  return (
    <tr
      className={cn(
        "bg-card hover:bg-subtle",
        isSelected && "bg-accent",
        product.needsAttention && "bg-warning-soft hover:bg-warning-soft",
        product.archivedAt && "text-muted-foreground",
      )}
      onContextMenu={(event) => {
        event.preventDefault();
        onContextOpenChange(true);
      }}
    >
      {canEdit ? (
        <td
          className={cn(
            td,
            "sticky left-0 z-[1] w-11 bg-inherit px-0 text-center",
          )}
        >
          <Checkbox
            aria-label={`Select ${product.displayName}`}
            className="coarse:after:-inset-3.5"
            checked={isSelected}
            disabled={converting || isPlaceholderData}
            onClick={onRowCheckboxClick}
            onCheckedChange={(checked) => onToggle(checked === true)}
          />
        </td>
      ) : null}
      <ProductNameCell product={product} canEdit={canEdit} />
      <td className={cn(td, "tabular")}>{product.cardNumber ?? "—"}</td>
      <td className={td}>{product.setName ?? product.category ?? "—"}</td>
      <td className={td}>{product.kind === "sealed" ? "Sealed" : "Card"}</td>
      <td className={td}>{product.variant}</td>
      <td className={td}>
        {product.pokewalletCardId ? (
          <Badge tone="buy">Linked</Badge>
        ) : (
          <Badge tone="outline">Not linked</Badge>
        )}
      </td>
      <td className={cn(td, "text-right")}>
        <ThresholdCell product={product} canEdit={canEdit} />
      </td>
      <td className={cn(td, "tabular text-right")}>
        {stock ??
          (stockLoading ? <Skeleton className="ml-auto h-3.5 w-6" /> : "—")}
      </td>
      <td className={cn(td, "text-right")}>
        <span className="flex flex-col items-end">
          <Money value={product.marketPrice} />
          {product.marketPriceAt ? (
            <span className="text-2xs text-muted-foreground">
              as of {formatPriceDate(product.marketPriceAt)}
            </span>
          ) : null}
        </span>
      </td>
      <td className={cn(td, "w-12 text-center")}>
        <DropdownMenu open={contextOpen} onOpenChange={onContextOpenChange}>
          <DropdownMenuTrigger asChild>
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={`Actions for ${product.displayName}`}
            >
              <Ellipsis aria-hidden />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent
            align="end"
            className="max-h-[var(--radix-dropdown-menu-content-available-height)] overflow-y-auto"
          >
            <DropdownMenuItem
              onSelect={() => onNavigate(`/catalog/${product.id}`)}
            >
              Open
            </DropdownMenuItem>
            <DropdownMenuItem
              onSelect={() => onNavigate(checkPriceHref(product.displayName))}
            >
              Check price
            </DropdownMenuItem>
            {canEdit ? (
              <CatalogRowEditMenuItems
                product={product}
                isSelected={isSelected}
                selectedProducts={selectedProducts}
                converting={converting}
                isAdmin={isAdmin}
                attentionPending={attentionPending}
                onNewBuy={onNewBuy}
                onChange={onChange}
                onAttention={onAttention}
                onLink={onLink}
                onArchive={onArchive}
              />
            ) : null}
          </DropdownMenuContent>
        </DropdownMenu>
      </td>
    </tr>
  );
}

function CatalogBulkEditActions({
  selectedProducts,
  converting,
  onChange,
}: {
  selectedProducts: Product[];
  converting: boolean;
  onChange: (change: CatalogChange) => void;
}) {
  return (
    <>
      {(["card", "sealed"] as const).map((type) => (
        <Button
          key={type}
          size="sm"
          variant="outline"
          className="whitespace-nowrap coarse:h-11"
          disabled={converting}
          onClick={() =>
            onChange({
              products: selectedProducts,
              label: type === "card" ? "Card" : "Sealed",
              patch: { kind: type },
            })
          }
        >
          Change to {type === "card" ? "Card" : "Sealed"}
        </Button>
      ))}
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            size="sm"
            variant="outline"
            className="whitespace-nowrap coarse:h-11"
            disabled={converting}
          >
            Change Variant
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent>
          {VARIANTS.map((variant) => (
            <DropdownMenuItem
              key={variant}
              onSelect={() =>
                onChange({
                  products: selectedProducts,
                  label: variant,
                  patch: { variant },
                })
              }
            >
              {variant}
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
    </>
  );
}

function CatalogTableSection({
  tableScroll,
  headerCheckbox,
  rows,
  isPending,
  isPlaceholderData,
  canEdit,
  isAdmin,
  selected,
  selectedOnPage,
  selectedProducts,
  converting,
  stockById,
  stockLoading,
  contextId,
  attentionPending,
  page,
  total,
  onSelectAll,
  onRowCheckboxClick,
  onToggleProduct,
  onContextId,
  onNavigate,
  onNewBuy,
  onChange,
  onAttention,
  onLink,
  onArchive,
  onPageChange,
}: {
  tableScroll: RefObject<HTMLDivElement>;
  headerCheckbox: RefObject<HTMLButtonElement>;
  rows: Product[];
  isPending: boolean;
  isPlaceholderData: boolean;
  canEdit: boolean;
  isAdmin: boolean;
  selected: Record<string, Product>;
  selectedOnPage: Product[];
  selectedProducts: Product[];
  converting: boolean;
  stockById: Map<string, number>;
  stockLoading: boolean;
  contextId: string | null;
  attentionPending: boolean;
  page: number;
  total: number;
  onSelectAll: (checked: boolean) => void;
  onRowCheckboxClick: (
    event: MouseEvent<HTMLButtonElement>,
    product: Product,
  ) => void;
  onToggleProduct: (product: Product, checked: boolean) => void;
  onContextId: (id: string | null) => void;
  onNavigate: (to: string) => void;
  onNewBuy: (productId: string) => void;
  onChange: (change: CatalogChange) => void;
  onAttention: (product: Product, value: boolean) => void;
  onLink: (product: Product) => void;
  onArchive: (product: Product) => void;
  onPageChange: (nextPage: number | null) => void;
}) {
  const headerChecked =
    rows.length && selectedOnPage.length === rows.length
      ? true
      : selectedOnPage.length
        ? "indeterminate"
        : false;
  return (
    <div className="px-4 md:px-6 xl:px-8">
      <div
        ref={tableScroll}
        className="relative max-h-[calc(100dvh-18rem)] min-h-64 overflow-auto rounded-lg border bg-card"
      >
        <table className="w-max min-w-full border-separate border-spacing-0">
          <thead className="sticky top-0 z-[2]">
            <tr>
              {canEdit ? (
                <th
                  className={cn(
                    th,
                    "sticky left-0 z-[3] w-11 px-0 text-center",
                  )}
                >
                  <Checkbox
                    ref={headerCheckbox}
                    aria-label="Select all products on this page"
                    className="coarse:after:-inset-3.5"
                    checked={headerChecked}
                    disabled={!rows.length || converting || isPlaceholderData}
                    onCheckedChange={(checked) => onSelectAll(checked === true)}
                  />
                </th>
              ) : null}
              <th
                className={cn(
                  th,
                  "sticky z-[3]",
                  canEdit ? "left-11" : "left-0",
                )}
              >
                Product
              </th>
              <th className={th}>Number</th>
              <th className={th}>Set</th>
              <th className={th}>Type</th>
              <th className={th}>Variant</th>
              <th className={th}>PokeWallet</th>
              <th className={cn(th, "text-right")}>Low stock at</th>
              <th className={cn(th, "text-right")}>In stock</th>
              <th className={cn(th, "text-right")}>Market</th>
              <th className={th}>
                <span className="sr-only">Actions</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {isPending
              ? Array.from({ length: 10 }, (_, i) => (
                  <tr key={i} aria-hidden>
                    {Array.from({ length: canEdit ? 11 : 10 }, (__, j) => (
                      <td key={j} className={td}>
                        <Skeleton className="h-3.5 w-16" />
                      </td>
                    ))}
                  </tr>
                ))
              : rows.map((p) => (
                  <CatalogProductRow
                    key={p.id}
                    product={p}
                    canEdit={canEdit}
                    isAdmin={isAdmin}
                    isSelected={!!selected[p.id]}
                    selectedProducts={selectedProducts}
                    converting={converting}
                    isPlaceholderData={isPlaceholderData}
                    stock={stockById.get(p.id)}
                    stockLoading={stockLoading}
                    contextOpen={contextId === p.id}
                    attentionPending={attentionPending}
                    onContextOpenChange={(open) =>
                      onContextId(open ? p.id : null)
                    }
                    onRowCheckboxClick={(event) => onRowCheckboxClick(event, p)}
                    onToggle={(checked) => onToggleProduct(p, checked)}
                    onNavigate={onNavigate}
                    onNewBuy={() => onNewBuy(p.id)}
                    onChange={onChange}
                    onAttention={(value) => onAttention(p, value)}
                    onLink={() => onLink(p)}
                    onArchive={() => onArchive(p)}
                  />
                ))}
          </tbody>
        </table>
        {!(isPending || rows.length) ? (
          <EmptyState
            icon={Library}
            title="Your catalog is empty. Products appear here when you log a buy or import your sheet."
          />
        ) : null}
      </div>
      {total > PAGE_SIZE ? (
        <div className="mt-3 flex items-center justify-end gap-2 text-sm">
          <Button
            variant="outline"
            size="sm"
            disabled={page <= 1}
            onClick={() => onPageChange(page - 1 > 1 ? page - 1 : null)}
          >
            Previous
          </Button>
          <span className="tabular">
            Page {page} of {Math.ceil(total / PAGE_SIZE)}
          </span>
          <Button
            variant="outline"
            size="sm"
            disabled={page * PAGE_SIZE >= total}
            onClick={() => onPageChange(page + 1)}
          >
            Next
          </Button>
        </div>
      ) : null}
    </div>
  );
}

function CatalogFailuresAlert({ failures }: { failures: CatalogFailure[] }) {
  if (!failures.length) return null;
  return (
    <div
      role="alert"
      className="mx-4 rounded-md border border-destructive/40 bg-destructive/5 p-3 text-sm md:mx-6 xl:mx-8"
    >
      <p className="font-medium">
        Could not change these products. They remain selected for retry:
      </p>
      <ul className="mt-1 list-inside list-disc">
        {failures.map((failure) => (
          <li key={failure.id}>
            {failure.name}: {failure.reason}
          </li>
        ))}
      </ul>
    </div>
  );
}

function parseCatalogFilters(params: URLSearchParams) {
  const kindParam = params.get("kind");
  const linkParam = params.get("pokewalletLink");
  const kind: "all" | "card" | "sealed" =
    kindParam === "card" || kindParam === "sealed" ? kindParam : "all";
  const pokewalletLink: "all" | "linked" | "unlinked" =
    linkParam === "linked" || linkParam === "unlinked" ? linkParam : "all";
  const page = Number(params.get("page") ?? 1) || 1;
  const archived = params.get("archived") === "1";
  const needsAttention = params.get("needsAttention") === "true";
  return {
    q: params.get("q") ?? "",
    mode: params.get("mode"),
    kind,
    pokewalletLink,
    page,
    archived,
    needsAttention,
    selectionScope: JSON.stringify([
      params.get("q"),
      kindParam,
      params.get("archived"),
      linkParam,
      params.get("page"),
      params.get("sort"),
      params.get("needsAttention"),
    ]),
  };
}

async function runCatalogUpdates(
  action: CatalogChange,
): Promise<CatalogFailure[]> {
  const failed: CatalogFailure[] = [];
  for (const product of action.products) {
    try {
      await api("products.update", {
        params: { id: product.id },
        body: action.patch,
      });
    } catch (error) {
      failed.push({
        id: product.id,
        name: product.displayName,
        reason: errorMessage(error),
      });
    }
  }
  return failed;
}

function restoredSelectionFromLink(
  pendingRestore: SavedCatalogSelection,
  rows: Product[],
): Record<string, Product> {
  const session = readLinkSession();
  const linked = session?.id === pendingRestore.sessionId ? session.status : {};
  const keep = new Set(
    pendingRestore.ids.filter((id) => linked[id]?.state !== "linked"),
  );
  return Object.fromEntries(
    rows.filter((row) => keep.has(row.id)).map((row) => [row.id, row]),
  );
}

function rangeSelectEntries(
  rows: Product[],
  anchorId: string | null,
  targetId: string,
): Record<string, Product> | null {
  if (anchorId === null) return null;
  const start = rows.findIndex((row) => row.id === anchorId);
  const end = rows.findIndex((row) => row.id === targetId);
  if (start < 0 || end < 0) return null;
  return Object.fromEntries(
    rows
      .slice(Math.min(start, end), Math.max(start, end) + 1)
      .map((row) => [row.id, row]),
  );
}

function CatalogDialogs({
  linking,
  merging,
  confirmLink,
  linkCount,
  change,
  onCloseLinking,
  onCloseMerging,
  onMerged,
  onConfirmLinkChange,
  onConfirmLink,
  onCloseChange,
  onConfirmChange,
}: {
  linking: Product | null;
  merging: Product[] | null;
  confirmLink: boolean;
  linkCount: number;
  change: CatalogChange | null;
  onCloseLinking: () => void;
  onCloseMerging: () => void;
  onMerged: () => void;
  onConfirmLinkChange: (open: boolean) => void;
  onConfirmLink: () => void;
  onCloseChange: () => void;
  onConfirmChange: (action: CatalogChange) => void;
}) {
  return (
    <>
      <LinkPokewalletDialog product={linking} onClose={onCloseLinking} />
      <MergeProductsDialog
        products={merging}
        onClose={onCloseMerging}
        onMerged={onMerged}
      />
      <ConfirmDialog
        open={confirmLink}
        onOpenChange={onConfirmLinkChange}
        title={`Link ${linkCount} products?`}
        description={lookupEstimate(linkCount)}
        confirmLabel={`Look up ${linkCount} products`}
        onConfirm={onConfirmLink}
      />
      <ConfirmDialog
        open={!!change}
        onOpenChange={(open) => {
          if (!open) onCloseChange();
        }}
        title={`Change ${change?.products.length ?? 0} products to ${change?.label ?? ""}?`}
        description="Only these products will change. Their inventory and transaction history stay linked."
        confirmLabel={`Change to ${change?.label ?? ""}`}
        onConfirm={() => {
          if (change) onConfirmChange(change);
          onCloseChange();
        }}
      />
    </>
  );
}

function buildCatalogQuery(filters: ReturnType<typeof parseCatalogFilters>) {
  return {
    needsAttention: filters.needsAttention ? "true" : undefined,
    pokewalletLink:
      filters.pokewalletLink === "all" ? undefined : filters.pokewalletLink,
    q: filters.q || undefined,
    kind: filters.kind === "all" ? undefined : filters.kind,
    includeArchived: filters.archived ? "true" : undefined,
    page: filters.page,
    pageSize: PAGE_SIZE,
    sort: "displayName:asc",
  };
}

function retainFailedSelection(
  current: Record<string, Product>,
  action: CatalogChange,
  failed: CatalogFailure[],
): Record<string, Product> {
  const next = { ...current };
  for (const product of action.products) delete next[product.id];
  for (const failure of failed) {
    const match = action.products.find((product) => product.id === failure.id);
    if (match) next[failure.id] = match;
  }
  return next;
}

function togglePageSelection(
  current: Record<string, Product>,
  rows: Product[],
  checked: boolean,
): Record<string, Product> {
  const next = { ...current };
  for (const product of rows) {
    if (checked) next[product.id] = product;
    else delete next[product.id];
  }
  return next;
}

function useCatalogRowMutations() {
  const queryClient = useQueryClient();
  const archive = useMutation({
    mutationFn: (p: Product) =>
      api("products.update", {
        params: { id: p.id },
        body: { archived: !p.archivedAt },
      }),
    onSuccess: (p) => {
      toast({
        title: p.archivedAt
          ? `Archived ${p.displayName}.`
          : `Restored ${p.displayName}.`,
      });
      void queryClient.invalidateQueries({ queryKey: ["products"] });
    },
    onError: (e) => toast({ title: errorMessage(e), tone: "error" }),
  });

  const attention = useMutation({
    mutationFn: ({ product, value }: { product: Product; value: boolean }) =>
      api("products.attention", {
        params: { id: product.id },
        body: { needsAttention: value },
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["products"] });
    },
    onError: (error) => toast({ title: errorMessage(error), tone: "error" }),
  });

  return { archive, attention };
}

function CatalogAttentionToggle({
  isAdmin,
  active,
  unresolvedCount,
  onToggle,
}: {
  isAdmin: boolean;
  active: boolean;
  unresolvedCount: number | undefined;
  onToggle: () => void;
}) {
  if (!isAdmin) return null;
  return (
    <div className="flex flex-wrap items-center gap-2 px-4 md:px-6 xl:px-8">
      <Button
        variant={active ? "secondary" : "outline"}
        size="sm"
        aria-pressed={active}
        onClick={onToggle}
      >
        <TriangleAlert aria-hidden /> Needs attention ({unresolvedCount ?? "…"})
      </Button>
    </div>
  );
}

function catalogToastSummary(
  totalCount: number,
  label: string,
  failedCount: number,
): { title: string; tone: "warning" | "success" } {
  return {
    title: failedCount
      ? `Changed ${totalCount - failedCount} products; ${failedCount} failed.`
      : `Changed ${totalCount} products to ${label}.`,
    tone: failedCount ? "warning" : "success",
  };
}

export default function CatalogPage() {
  const [params, update] = useUrlState();
  const navigate = useNavigate();
  const location = useLocation();
  const tableScroll = useRef<HTMLDivElement | null>(null);
  const [confirmLink, setConfirmLink] = useState(false);
  const openDrawer = useOpenDrawer();
  const queryClient = useQueryClient();
  const { can } = useAuth();
  const canEdit = can("editor");
  const isAdmin = can("admin");
  const isMdUp = useIsMdUp();
  const [barHeight, setBarHeight] = useState(0);
  const lastClicked = useRef<string | null>(null);
  const headerCheckbox = useRef<HTMLButtonElement | null>(null);
  // Back (or Back to catalog) from the linking page restores the selection, minus the products linked there.
  const [pendingRestore, setPendingRestore] =
    useState<SavedCatalogSelection | null>(() =>
      readInitialPendingRestore(location.key, location.search, location.state),
    );
  const [linking, setLinking] = useState<Product | null>(null);
  const [selected, setSelected] = useState<Record<string, Product>>({});
  const [change, setChange] = useState<CatalogChange | null>(null);
  const [contextId, setContextId] = useState<string | null>(null);
  const [converting, setConverting] = useState(false);
  const [merging, setMerging] = useState<Product[] | null>(null);
  const [failures, setFailures] = useState<CatalogFailure[]>([]);

  const filters = parseCatalogFilters(params);
  const selectionGeneration = useRef(0);
  // Clear only when the scope changes, never on mount, so a Back restore cannot depend on effect order.
  const lastScope = useRef(filters.selectionScope);
  useEffect(() => {
    if (lastScope.current === filters.selectionScope) return;
    lastScope.current = filters.selectionScope;
    selectionGeneration.current += 1;
    setSelected({});
    setFailures([]);
    setPendingRestore(null);
    lastClicked.current = null;
  }, [filters.selectionScope]);

  const query = buildCatalogQuery(filters);
  const list = useQuery({
    queryKey: ["products", "list", query],
    queryFn: ({ signal }) => apiEnvelope("products.list", { query, signal }),
    placeholderData: keepPreviousData,
  });
  const rows = list.data?.data ?? [];
  const selectedProducts = Object.values(selected);
  const selectedOnPage = rows.filter((row) => selected[row.id]);
  const unlinkedOnPage = rows.filter(isLinkable);
  // Link counts use the current rows, so a product linked or archived since it was selected is not sent to linking.
  const linkSummary = isAdmin ? summarizeLinkSelection(selectedOnPage) : null;
  const mergeSummary =
    isAdmin && selectedProducts.length >= MIN_MERGE_PRODUCTS
      ? { disabledReason: mergeBlockReason(selectedProducts) }
      : null;
  const total = list.data?.meta?.total ?? rows.length;
  const ids = rows.map((r) => r.id).join(",");
  const stock = useQuery({
    queryKey: ["inventory", "catalog-stock", ids],
    queryFn: ({ signal }) =>
      api("inventory.list", {
        query: { productIds: ids, pageSize: PAGE_SIZE },
        signal,
      }),
    enabled: !!ids,
    placeholderData: keepPreviousData,
  });
  const stockLoading = stock.isPending || stock.isPlaceholderData;
  const stockById = new Map(
    (stock.data ?? []).map((r) => [r.productId, r.inStock]),
  );

  // Coming back from linking: restore where the user was in the list.
  useEffect(() => {
    if (list.isPending || !rows.length) return;
    restoreCatalogScroll(location.search, tableScroll.current);
  }, [list.isPending, rows.length, location.search]);

  useEffect(() => {
    if (filters.mode === "link") update({ mode: null }, { replace: true });
  }, [filters.mode, update]);

  useEffect(() => {
    if (!pendingRestore || list.isPending || list.isPlaceholderData) return;
    if (!list.isError) {
      setSelected(restoredSelectionFromLink(pendingRestore, rows));
    }
    setPendingRestore(null);
  }, [
    pendingRestore,
    list.isPending,
    list.isPlaceholderData,
    list.isError,
    rows,
  ]);

  const clearSelection = () => {
    setSelected({});
    setFailures([]);
    lastClicked.current = null;
    headerCheckbox.current?.focus();
  };

  const startLinking = () => {
    const chosen = linkSummary?.toLink ?? [];
    if (!chosen.length) return;
    saveCatalogScroll(location.search, tableScroll.current);
    const session = startLinkSession(
      chosen,
      Object.fromEntries(
        chosen.flatMap((row) =>
          stockById.has(row.id) ? [[row.id, stockById.get(row.id)!]] : [],
        ),
      ),
      location.pathname + location.search,
    );
    saveCatalogSelection({
      key: location.key,
      search: location.search,
      sessionId: session.id,
      ids: selectedOnPage.map((row) => row.id),
    });
    navigate("/catalog/link", { state: { fromCatalog: true } });
  };
  const linkCount = linkSummary?.toLink.length ?? 0;
  const { archive, attention } = useCatalogRowMutations();

  const toggleProduct = (product: Product, checked: boolean) => {
    setSelected((current) => {
      const next = { ...current };
      if (checked) next[product.id] = product;
      else delete next[product.id];
      return next;
    });
    setFailures([]);
  };

  const handleRowCheckboxClick = (
    event: MouseEvent<HTMLButtonElement>,
    product: Product,
  ) => {
    if (event.shiftKey) {
      const range = rangeSelectEntries(rows, lastClicked.current, product.id);
      if (range) {
        event.preventDefault();
        setSelected((current) => ({ ...current, ...range }));
        setFailures([]);
      }
    }
    lastClicked.current = product.id;
  };

  const applyChange = async (action: CatalogChange) => {
    if (converting || !action.products.length) return;
    const generation = selectionGeneration.current;
    setConverting(true);
    const failed = await runCatalogUpdates(action);
    const sameGeneration = generation === selectionGeneration.current;
    if (sameGeneration) {
      setSelected((current) => retainFailedSelection(current, action, failed));
      setFailures(failed);
    }
    setConverting(false);
    await queryClient.invalidateQueries({ queryKey: ["products"] });
    await queryClient.invalidateQueries({ queryKey: ["inventory"] });
    toast(
      catalogToastSummary(action.products.length, action.label, failed.length),
    );
  };

  const mobileBottomPadding =
    !isMdUp && selectedProducts.length && barHeight
      ? { paddingBottom: barHeight + 24 }
      : undefined;

  // On mobile the selection bar is pinned over the page bottom; pad by its measured height so the last rows stay reachable.
  return (
    <div className="flex flex-col gap-4 py-6" style={mobileBottomPadding}>
      <div className="mx-auto w-full max-w-screen-2xl px-4 md:px-6 xl:px-8">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <PageHeader
            compactOnMobile
            title="Catalog"
            description="Every card and sealed product you've logged. New entries appear when a transaction uses an unknown name and set."
          />
        </div>
      </div>
      <CatalogFilterBar
        q={filters.q}
        kind={filters.kind}
        pokewalletLink={filters.pokewalletLink}
        archived={filters.archived}
        onUpdate={update}
      />
      <CatalogAttentionToggle
        isAdmin={isAdmin}
        active={filters.needsAttention}
        unresolvedCount={list.data?.meta?.unresolvedCount}
        onToggle={() =>
          update({
            needsAttention: filters.needsAttention ? null : "true",
            page: null,
          })
        }
      />
      {canEdit ? (
        <CatalogSelectionBar
          count={selectedProducts.length}
          link={linkSummary}
          busy={converting}
          onHeightChange={setBarHeight}
          onLink={() =>
            linkCount > CONFIRM_LINK_SELECTION
              ? setConfirmLink(true)
              : startLinking()
          }
          merge={mergeSummary}
          onMerge={() => setMerging(selectedProducts)}
          onClear={clearSelection}
          unlinkedOnPage={
            isAdmin && !list.isPending ? unlinkedOnPage.length : null
          }
          onSelectUnlinked={() => {
            setSelected(
              Object.fromEntries(unlinkedOnPage.map((row) => [row.id, row])),
            );
            setFailures([]);
            lastClicked.current = null;
          }}
        >
          <CatalogBulkEditActions
            selectedProducts={selectedProducts}
            converting={converting}
            onChange={setChange}
          />
        </CatalogSelectionBar>
      ) : null}
      <CatalogFailuresAlert failures={failures} />
      {list.error ? (
        <ErrorState
          title="Couldn't load the catalog."
          body={errorMessage(list.error)}
          onRetry={() => void list.refetch()}
        />
      ) : (
        <CatalogTableSection
          tableScroll={tableScroll}
          headerCheckbox={headerCheckbox}
          rows={rows}
          isPending={list.isPending}
          isPlaceholderData={list.isPlaceholderData}
          canEdit={canEdit}
          isAdmin={isAdmin}
          selected={selected}
          selectedOnPage={selectedOnPage}
          selectedProducts={selectedProducts}
          converting={converting}
          stockById={stockById}
          stockLoading={stockLoading}
          contextId={contextId}
          attentionPending={attention.isPending}
          page={filters.page}
          total={total}
          onSelectAll={(checked) => {
            setSelected((current) =>
              togglePageSelection(current, rows, checked),
            );
            setFailures([]);
          }}
          onRowCheckboxClick={handleRowCheckboxClick}
          onToggleProduct={toggleProduct}
          onContextId={setContextId}
          onNavigate={navigate}
          onNewBuy={(productId) =>
            openDrawer(newTransactionHref({ type: "buy", productId }))
          }
          onChange={setChange}
          onAttention={(product, value) => attention.mutate({ product, value })}
          onLink={setLinking}
          onArchive={(product) => archive.mutate(product)}
          onPageChange={(nextPage) => update({ page: nextPage })}
        />
      )}
      <CatalogDialogs
        linking={linking}
        merging={merging}
        confirmLink={confirmLink}
        linkCount={linkCount}
        change={change}
        onCloseLinking={() => setLinking(null)}
        onCloseMerging={() => setMerging(null)}
        onMerged={() => {
          setMerging(null);
          clearSelection();
        }}
        onConfirmLinkChange={setConfirmLink}
        onConfirmLink={() => {
          setConfirmLink(false);
          startLinking();
        }}
        onCloseChange={() => setChange(null)}
        onConfirmChange={(action) => void applyChange(action)}
      />
    </div>
  );
}
