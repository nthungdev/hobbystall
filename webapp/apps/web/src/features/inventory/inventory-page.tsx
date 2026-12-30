import {
  type INVENTORY_SORT_FIELDS,
  type InventoryRow,
  type InventoryTotals,
  marketPriceForVariant,
  priceAsOfLine,
} from "@hobbystall/shared";
import {
  keepPreviousData,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Boxes,
  ChevronRight,
  Download,
  Ellipsis,
  TriangleExclamationPoint,
} from "lucide-react";
import { Fragment, useId, useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useAuth } from "@/components/auth/auth-provider";
import { CardImage } from "@/components/card-image";
import { Money, PercentText, Qty } from "@/components/money";
import { EmptyState, ErrorState, PageHeader } from "@/components/states";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Field } from "@/components/ui/field";
import { SearchBox } from "@/components/ui/search-box";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { Skeleton } from "@/components/ui/skeleton";
import { toast } from "@/components/ui/toast";
import { Tooltip } from "@/components/ui/tooltip";
import { api, apiEnvelope, exportCsvUrl } from "@/lib/api-client";
import { errorMessage, pokewalletErrorMessage } from "@/lib/errors";
import {
  checkPriceHref,
  newConversionHref,
  newTransactionHref,
  useOpenDrawer,
} from "@/lib/navigation";
import { quotaLine, useQuota } from "@/lib/quota-store";
import { useUrlState } from "@/lib/url-state";
import { cn } from "@/lib/utils";

type Group = "set" | "type" | "none";
type SortField = (typeof INVENTORY_SORT_FIELDS)[number];

interface Column {
  id: string;
  label: string;
  sort?: SortField;
  align?: "right";
  render: (row: InventoryRow) => React.ReactNode;
}

const th =
  "h-10 whitespace-nowrap border-b bg-muted px-3 text-left text-xs font-semibold text-muted-foreground";
const td = "h-11 whitespace-nowrap border-b px-3 text-sm";

const COLUMNS: Column[] = [
  { id: "category", label: "Set", sort: "category", render: (r) => r.category },
  {
    id: "inStock",
    label: "In stock",
    sort: "inStock",
    align: "right",
    render: (r) =>
      r.inStock < 0 ? (
        <Tooltip content="More sold than bought. Check the ledger.">
          <button
            type="button"
            className="inline-flex items-center gap-1 text-loss"
          >
            <TriangleExclamationPoint className="size-3.5" aria-hidden />
            <Qty value={r.inStock} />
            <span className="sr-only">
              More sold than bought. Check the ledger.
            </span>
          </button>
        </Tooltip>
      ) : (
        <Qty value={r.inStock} />
      ),
  },
  {
    id: "avgBuyCost",
    label: "Avg buy cost",
    sort: "avgBuyCost",
    align: "right",
    render: (r) => <Money value={r.avgBuyCost} />,
  },
  {
    id: "inventoryValue",
    label: "Cost basis",
    sort: "inventoryValue",
    align: "right",
    render: (r) => <Money value={r.inventoryValue} />,
  },
  {
    id: "market",
    label: "Market",
    align: "right",
    render: (r) =>
      r.marketPrice === null ? (
        "—"
      ) : (
        <Tooltip
          content={priceAsOfLine(r.marketPriceAt) ?? "Price date unknown"}
        >
          <button type="button" className="tabular">
            <Money value={r.marketPrice} />
          </button>
        </Tooltip>
      ),
  },
  {
    id: "marketValue",
    label: "Value at market",
    sort: "marketValue",
    align: "right",
    render: (r) => <Money value={r.marketValue} />,
  },
  {
    id: "unrealizedPnl",
    label: "Unrealized P/L",
    sort: "unrealizedPnl",
    align: "right",
    render: (r) => <Money value={r.unrealizedPnl} signed />,
  },
  {
    id: "sellQty",
    label: "Sold qty",
    sort: "sellQty",
    align: "right",
    render: (r) => <Qty value={r.sellQty} />,
  },
  {
    id: "avgSoldPrice",
    label: "Avg sold price",
    sort: "avgSoldPrice",
    align: "right",
    render: (r) => <Money value={r.avgSoldPrice} />,
  },
  {
    id: "totalProfit",
    label: "Realized profit",
    sort: "totalProfit",
    align: "right",
    render: (r) => <Money value={r.totalProfit} signed />,
  },
  {
    id: "profitMargin",
    label: "Margin",
    sort: "profitMargin",
    align: "right",
    render: (r) => <PercentText value={r.profitMargin} digits={2} signed />,
  },
];

function sum(
  rows: InventoryRow[],
  pick: (r: InventoryRow) => number | null,
): number {
  return rows.reduce((s, r) => s + (pick(r) ?? 0), 0);
}

function InventoryHeaderCell({
  label,
  field,
  sortField,
  sortDir,
  align,
  extra,
  onSort,
}: {
  label: string;
  field: SortField | undefined;
  sortField: string | undefined;
  sortDir: string | undefined;
  align?: "right";
  extra?: string;
  onSort: (field: SortField) => void;
}) {
  const active = Boolean(field && sortField === field);
  const ariaSort = active
    ? sortDir === "desc"
      ? "descending"
      : "ascending"
    : field
      ? "none"
      : undefined;
  return (
    <th
      scope="col"
      aria-sort={ariaSort}
      className={cn(th, align === "right" && "text-right", extra)}
    >
      {field ? (
        <button
          type="button"
          onClick={() => onSort(field)}
          className={cn(
            "inline-flex items-center gap-1 rounded-sm hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
            align === "right" && "flex-row-reverse",
          )}
        >
          {label}
          {!active ? (
            <ArrowUpDown className="size-3 opacity-50" aria-hidden />
          ) : sortDir === "desc" ? (
            <ArrowDown className="size-3" aria-hidden />
          ) : (
            <ArrowUp className="size-3" aria-hidden />
          )}
        </button>
      ) : (
        label
      )}
    </th>
  );
}

function InventoryGroupHeader({
  groupKey,
  rows,
  open,
  onToggle,
}: {
  groupKey: string;
  rows: InventoryRow[];
  open: boolean;
  onToggle: () => void;
}) {
  return (
    <tr className="bg-subtle">
      <th
        scope="rowgroup"
        className={cn(td, "sticky left-0 z-[1] bg-subtle text-left")}
      >
        <button
          type="button"
          aria-expanded={open}
          onClick={onToggle}
          className="inline-flex items-center gap-1 rounded-md px-1 font-semibold hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <ChevronRight
            className={cn(
              "size-4 transition-transform duration-base",
              open && "rotate-90",
            )}
            aria-hidden
          />
          {groupKey}{" "}
          <span className="font-normal text-muted-foreground">
            ({rows.length})
          </span>
        </button>
      </th>
      <td className={td} />
      <td className={cn(td, "tabular text-right font-semibold")}>
        <Qty value={sum(rows, (r) => r.inStock)} />
      </td>
      <td className={td} />
      <td className={cn(td, "text-right font-semibold")}>
        <Money value={sum(rows, (r) => r.inventoryValue)} />
      </td>
      <td className={td} />
      <td className={cn(td, "text-right font-semibold")}>
        <Money value={sum(rows, (r) => r.marketValue)} />
      </td>
      <td className={cn(td, "text-right font-semibold")}>
        <Money value={sum(rows, (r) => r.unrealizedPnl)} signed />
      </td>
      <td className={td} colSpan={5} />
    </tr>
  );
}

function InventoryTotalsFooter({
  rows,
  totals,
}: {
  rows: InventoryRow[];
  totals: Partial<InventoryTotals> | undefined;
}) {
  return (
    <tfoot className="sticky bottom-0 z-[2]">
      <tr className="bg-muted">
        <th
          scope="row"
          className="sticky left-0 z-[3] h-10 border-t bg-muted px-3 text-left text-sm font-semibold"
        >
          Total ({totals?.items ?? rows.length} items)
        </th>
        <td className="border-t bg-muted" />
        <td className="tabular border-t bg-muted px-3 text-right text-sm font-semibold">
          <Qty value={totals?.inStock ?? sum(rows, (r) => r.inStock)} />
        </td>
        <td className="border-t bg-muted" />
        <td className="border-t bg-muted px-3 text-right text-sm font-semibold">
          <Money
            value={totals?.inventoryValue ?? sum(rows, (r) => r.inventoryValue)}
          />
        </td>
        <td className="border-t bg-muted" />
        <td className="border-t bg-muted px-3 text-right text-sm font-semibold">
          <Money
            value={totals?.marketValue ?? sum(rows, (r) => r.marketValue)}
          />
        </td>
        <td className="border-t bg-muted px-3 text-right text-sm font-semibold">
          <Money
            value={totals?.unrealizedPnl ?? sum(rows, (r) => r.unrealizedPnl)}
            signed
          />
        </td>
        <td className="border-t bg-muted" />
        <td className="border-t bg-muted" />
        <td className="border-t bg-muted px-3 text-right text-sm font-semibold">
          <Money
            value={totals?.totalProfit ?? sum(rows, (r) => r.totalProfit)}
            signed
          />
        </td>
        <td className="border-t bg-muted" colSpan={2} />
      </tr>
    </tfoot>
  );
}

function groupInventoryRows(rows: InventoryRow[], group: Group) {
  if (group === "none") return [{ key: "", rows }];
  const map = new Map<string, InventoryRow[]>();
  for (const row of rows) {
    const key =
      group === "set"
        ? row.category
        : row.kind === "sealed"
          ? "Sealed"
          : "Card";
    map.set(key, [...(map.get(key) ?? []), row]);
  }
  return [...map.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, groupRows]) => ({ key, rows: groupRows }));
}

function InventoryRowActions({
  row,
  canEdit,
  onNavigate,
  onOpenDrawer,
  onRequestRefresh,
}: {
  row: InventoryRow;
  canEdit: boolean;
  onNavigate: (to: string) => void;
  onOpenDrawer: (href: string) => void;
  onRequestRefresh: (row: InventoryRow) => void;
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={`Actions for ${row.name}`}
        >
          <Ellipsis aria-hidden />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem onSelect={() => onNavigate(checkPriceHref(row.name))}>
          Check price
        </DropdownMenuItem>
        {canEdit && row.pokewalletCardId ? (
          <DropdownMenuItem onSelect={() => onRequestRefresh(row)}>
            Refresh market price
          </DropdownMenuItem>
        ) : null}
        {canEdit ? (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              onSelect={() =>
                onOpenDrawer(
                  newTransactionHref({ type: "buy", productId: row.productId }),
                )
              }
            >
              New buy
            </DropdownMenuItem>
            <DropdownMenuItem
              onSelect={() =>
                onOpenDrawer(
                  newTransactionHref({
                    type: "sell",
                    productId: row.productId,
                  }),
                )
              }
            >
              New sell
            </DropdownMenuItem>
            <DropdownMenuItem
              onSelect={() => onOpenDrawer(newConversionHref(row.productId))}
            >
              Convert from this
            </DropdownMenuItem>
          </>
        ) : null}
        <DropdownMenuSeparator />
        <DropdownMenuItem
          onSelect={() => onNavigate(`/catalog/${row.productId}`)}
        >
          Open in Catalog
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function InventoryTableRow({
  row,
  canEdit,
  onNavigate,
  onOpenDrawer,
  onRequestRefresh,
}: {
  row: InventoryRow;
  canEdit: boolean;
  onNavigate: (to: string) => void;
  onOpenDrawer: (href: string) => void;
  onRequestRefresh: (row: InventoryRow) => void;
}) {
  return (
    <tr className="bg-card hover:bg-subtle">
      <th
        scope="row"
        className={cn(
          td,
          "sticky left-0 z-[1] max-w-72 bg-inherit text-left font-medium max-md:max-w-56",
        )}
      >
        <span className="flex min-w-0 items-center gap-2">
          {row.pokewalletCardId ? (
            <CardImage
              cardId={row.pokewalletCardId}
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
            to={`/catalog/${row.productId}`}
            className="truncate hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            {row.name}
          </Link>
        </span>
      </th>
      {COLUMNS.map((c) => (
        <td
          key={c.id}
          className={cn(td, c.align === "right" && "tabular text-right")}
        >
          {c.render(row)}
        </td>
      ))}
      <td className={cn(td, "w-12 text-center")}>
        <InventoryRowActions
          row={row}
          canEdit={canEdit}
          onNavigate={onNavigate}
          onOpenDrawer={onOpenDrawer}
          onRequestRefresh={onRequestRefresh}
        />
      </td>
    </tr>
  );
}

function parseInventoryGroup(value: string | null): Group {
  return value === "set" || value === "type" ? value : "none";
}

function InventoryTableSection({
  rows,
  groups,
  totals,
  missingMarket,
  isPending,
  sortField,
  sortDir,
  collapsed,
  canEdit,
  onSort,
  onToggleGroup,
  onNavigate,
  onOpenDrawer,
  onRequestRefresh,
}: {
  rows: InventoryRow[];
  groups: { key: string; rows: InventoryRow[] }[];
  totals: Partial<InventoryTotals> | undefined;
  missingMarket: number;
  isPending: boolean;
  sortField: string | undefined;
  sortDir: string | undefined;
  collapsed: Set<string>;
  canEdit: boolean;
  onSort: (field: SortField) => void;
  onToggleGroup: (key: string) => void;
  onNavigate: (to: string) => void;
  onOpenDrawer: (href: string) => void;
  onRequestRefresh: (row: InventoryRow) => void;
}) {
  const renderRow = (r: InventoryRow) => (
    <InventoryTableRow
      key={r.productId}
      row={r}
      canEdit={canEdit}
      onNavigate={onNavigate}
      onOpenDrawer={onOpenDrawer}
      onRequestRefresh={onRequestRefresh}
    />
  );

  return (
    <div className="px-4 md:px-6 xl:px-8">
      <div className="relative max-h-[calc(100dvh-18rem)] min-h-64 overflow-auto rounded-lg border bg-card">
        <table className="w-max min-w-full border-separate border-spacing-0">
          <thead className="sticky top-0 z-[2]">
            <tr>
              <InventoryHeaderCell
                label="Product"
                field="name"
                sortField={sortField}
                sortDir={sortDir}
                extra="sticky left-0 z-[3]"
                onSort={onSort}
              />
              {COLUMNS.map((c) => (
                <InventoryHeaderCell
                  key={c.id}
                  label={c.label}
                  field={c.sort}
                  sortField={sortField}
                  sortDir={sortDir}
                  align={c.align}
                  onSort={onSort}
                />
              ))}
              <th className={th}>
                <span className="sr-only">Actions</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {isPending
              ? Array.from({ length: 10 }, (_, i) => (
                  <tr key={i} aria-hidden>
                    {Array.from({ length: COLUMNS.length + 2 }, (__, j) => (
                      <td key={j} className={td}>
                        <Skeleton className="h-3.5 w-16" />
                      </td>
                    ))}
                  </tr>
                ))
              : groups.map((g) => {
                  if (!g.key) return g.rows.map(renderRow);
                  const open = !collapsed.has(g.key);
                  return (
                    <Fragment key={g.key}>
                      <InventoryGroupHeader
                        groupKey={g.key}
                        rows={g.rows}
                        open={open}
                        onToggle={() => onToggleGroup(g.key)}
                      />
                      {open ? g.rows.map(renderRow) : null}
                    </Fragment>
                  );
                })}
          </tbody>
          {!isPending && rows.length ? (
            <InventoryTotalsFooter rows={rows} totals={totals} />
          ) : null}
        </table>
        {!(isPending || rows.length) ? (
          <EmptyState
            icon={Boxes}
            title="No stock yet. Inventory fills in as you log buys."
          />
        ) : null}
      </div>
      {missingMarket ? (
        <p className="mt-2 text-sm text-muted-foreground">
          {missingMarket} items have no market price.
        </p>
      ) : null}
    </div>
  );
}

export default function InventoryPage() {
  const lowId = useId();
  const hideZeroId = useId();
  const [params, update] = useUrlState();
  const navigate = useNavigate();
  const openDrawer = useOpenDrawer();
  const queryClient = useQueryClient();
  const quota = useQuota();
  const { can } = useAuth();
  const canEdit = can("editor");
  const group = parseInventoryGroup(params.get("group"));
  const low = params.get("low") === "1";
  const showZero = params.get("zero") === "1";
  const sort = params.get("sort") ?? "name:asc";
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [refreshRow, setRefreshRow] = useState<InventoryRow | null>(null);

  const query = {
    q: params.get("q") ?? undefined,
    stock: low ? "low" : "all",
    sort,
    pageSize: 200,
  } as const;
  const list = useQuery({
    queryKey: ["inventory", "list", query],
    queryFn: ({ signal }) => apiEnvelope("inventory.list", { query, signal }),
    placeholderData: keepPreviousData,
  });
  // The API has no "non-zero" stock filter, so Hide zero stock is applied to the loaded rows.
  const rows = useMemo(
    () => (list.data?.data ?? []).filter((r) => showZero || r.inStock !== 0),
    [list.data, showZero],
  );
  const totals = list.data?.meta?.totals as
    | Partial<InventoryTotals>
    | undefined;
  const missingMarket =
    totals?.itemsWithoutMarketPrice ??
    rows.filter((r) => r.marketPrice === null).length;

  const groups = useMemo(() => groupInventoryRows(rows, group), [rows, group]);

  const refreshMarket = useMutation({
    mutationFn: async (row: InventoryRow) => {
      const card = await api("pokewallet.card", {
        params: { id: row.pokewalletCardId! },
      });
      const price = marketPriceForVariant(card, row.variant);
      await api("products.update", {
        params: { id: row.productId },
        body: { marketPrice: price },
      });
      return price;
    },
    onSuccess: (price) => {
      toast({
        title:
          price === null
            ? "No TCGplayer price for this product."
            : "Market price updated.",
        tone: price === null ? "warning" : "success",
      });
      void queryClient.invalidateQueries({ queryKey: ["inventory"] });
    },
    onError: (error) =>
      toast({ title: pokewalletErrorMessage(error), tone: "error" }),
  });

  const [sortField, sortDir] = sort.split(":");
  const sortBy = (field: SortField) =>
    update({
      sort: `${field}:${sortField === field && sortDir === "asc" ? "desc" : "asc"}`,
    });

  const toggleGroup = (key: string) =>
    setCollapsed((s) => {
      const next = new Set(s);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });

  return (
    <div className="flex flex-col gap-4 py-6">
      <div className="mx-auto w-full max-w-screen-2xl px-4 md:px-6 xl:px-8">
        <PageHeader
          title="Inventory"
          description="Computed live from buys, sells and conversions. Market values use cached catalog prices."
          actions={
            <Button variant="outline" asChild>
              <a
                href={exportCsvUrl("inventory", {
                  q: query.q,
                  stock: query.stock,
                  sort,
                })}
                download
              >
                <Download aria-hidden /> Export CSV
              </a>
            </Button>
          }
        />
      </div>
      <div
        role="toolbar"
        aria-label="Inventory filters"
        className="flex flex-wrap items-end gap-3 px-4 md:px-6 xl:px-8"
      >
        <Field label="Search" className="min-w-0 flex-1 basis-56">
          <SearchBox
            value={params.get("q") ?? ""}
            placeholder="Product or set"
            onSearch={(q) => update({ q: q || null }, { replace: true })}
          />
        </Field>
        <div className="flex flex-col gap-1.5">
          <span className="text-sm font-medium">Group by</span>
          <SegmentedControl
            label="Group by"
            value={group}
            onValueChange={(v) => update({ group: v === "none" ? null : v })}
            options={[
              { value: "set", label: "Set" },
              { value: "type", label: "Product type" },
              { value: "none", label: "None" },
            ]}
          />
        </div>
        <label
          htmlFor={lowId}
          className="flex h-10 items-center gap-2 text-base"
        >
          <Checkbox
            id={lowId}
            checked={low}
            onCheckedChange={(v) => update({ low: v === true })}
          />
          Low stock only
        </label>
        <label
          htmlFor={hideZeroId}
          className="flex h-10 items-center gap-2 text-base"
        >
          <Checkbox
            id={hideZeroId}
            checked={!showZero}
            onCheckedChange={(v) => update({ zero: v !== true })}
          />
          Hide zero stock
        </label>
      </div>
      {list.error ? (
        <ErrorState
          title="Couldn't calculate inventory."
          body={errorMessage(list.error)}
          onRetry={() => void list.refetch()}
        />
      ) : (
        <InventoryTableSection
          rows={rows}
          groups={groups}
          totals={totals}
          missingMarket={missingMarket}
          isPending={list.isPending}
          sortField={sortField}
          sortDir={sortDir}
          collapsed={collapsed}
          canEdit={canEdit}
          onSort={sortBy}
          onToggleGroup={toggleGroup}
          onNavigate={navigate}
          onOpenDrawer={openDrawer}
          onRequestRefresh={setRefreshRow}
        />
      )}
      <ConfirmDialog
        open={!!refreshRow}
        onOpenChange={(open) => (open ? undefined : setRefreshRow(null))}
        title="Refresh market price?"
        description={`This uses 1 PokeWallet request. ${quotaLine(quota)}.`}
        confirmLabel="Refresh"
        onConfirm={() => {
          if (refreshRow) refreshMarket.mutate(refreshRow);
          setRefreshRow(null);
        }}
      />
    </div>
  );
}
