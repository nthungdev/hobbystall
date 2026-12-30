import {
  type MarketLimitsResponse,
  marketPercentTone,
  PAGE_SIZE_DEFAULT,
  type TRANSACTION_SORT_FIELDS,
  type Transaction,
  VARIANTS,
  type Variant,
} from "@hobbystall/shared";
import {
  keepPreviousData,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import {
  type ColumnDef,
  getCoreRowModel,
  type RowSelectionState,
  type SortingState,
  useReactTable,
  type VisibilityState,
} from "@tanstack/react-table";
import {
  ArrowLeftRight,
  ChevronLeft,
  ChevronRight,
  Columns3,
  Download,
  Ellipsis,
  Rows3,
  TriangleAlert,
} from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useAuth } from "@/components/auth/auth-provider";
import { BulkActionBar } from "@/components/data-grid/bulk-action-bar";
import { DataGrid, type Density } from "@/components/data-grid/data-grid";
import { Money } from "@/components/money";
import { EmptyState, ErrorState, PageHeader } from "@/components/states";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { SearchBox } from "@/components/ui/search-box";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { toast } from "@/components/ui/toast";
import { useMarketLimits } from "@/hooks/use-market-limits";
import { useIsMdUp } from "@/hooks/use-media-query";
import {
  api,
  apiEnvelope,
  exportCsvUrl,
  type QueryInput,
} from "@/lib/api-client";
import { errorMessage } from "@/lib/errors";
import {
  formatDateTime,
  formatMoney,
  formatPercent,
  moneyInputText,
  parseMoneyInput,
} from "@/lib/format";
import { useHotkeys } from "@/lib/hotkeys";
import {
  checkPriceHref,
  newTransactionHref,
  useOpenDrawer,
} from "@/lib/navigation";
import { readStorage, writeStorage } from "@/lib/storage";
import { useUrlState } from "@/lib/url-state";
import { cn } from "@/lib/utils";
import {
  type AmendPatch,
  amendBody,
  canUnvoid,
  downloadText,
  patchedRow,
  transactionsCsv,
  validateMoney,
  validateQty,
} from "./ledger-utils";

type TypeFilter = "all" | "buy" | "sell";
type SortField = (typeof TRANSACTION_SORT_FIELDS)[number];
const SORT_COLUMN: Record<string, SortField> = {
  occurredOn: "occurredOn",
  createdAt: "createdAt",
  product: "product",
  quantity: "quantity",
  unitPrice: "unitPrice",
  total: "total",
  where: "counterparty",
};
const COLUMN_FOR_SORT: Record<string, string> = Object.fromEntries(
  Object.entries(SORT_COLUMN).map(([col, field]) => [field, col]),
);
const DENSITY_KEY = "hobbystall.ledger.density";
const COLUMNS_KEY = "hobbystall.ledger.columns";
const BULK_CONFIRM_OVER = 10;

/** Reads ledger URL state: ?type=&from=&to=&where=&q=&voided=1&sort=&page=&pageSize= */
export function ledgerQuery(params: URLSearchParams): QueryInput {
  const type = params.get("type");
  return {
    type: type === "buy" || type === "sell" ? type : undefined,
    from: params.get("from") ?? undefined,
    to: params.get("to") ?? undefined,
    counterpartyId: params.get("where") ?? undefined,
    q: params.get("q") ?? undefined,
    needsAttention:
      params.get("needsAttention") === "true" ? "true" : undefined,
    includeVoided: params.get("voided") === "1" ? "true" : undefined,
    sort: params.get("sort") ?? "createdAt:desc",
    page: Number(params.get("page") ?? 1) || 1,
    pageSize:
      Number(params.get("pageSize") ?? PAGE_SIZE_DEFAULT) || PAGE_SIZE_DEFAULT,
  };
}

function sortingFromParam(sort: string): SortingState {
  const [field = "createdAt", dir = "desc"] = sort.split(":");
  const id = COLUMN_FOR_SORT[field];
  return id ? [{ id, desc: dir === "desc" }] : [];
}

type CounterpartyItem = {
  id: string;
  name: string;
  kind: "supplier" | "customer";
};

type ColumnHandlers = {
  amend: (
    t: Transaction,
    patch: AmendPatch,
    counterpartyName?: string,
  ) => Promise<void>;
  requestVoid: (ids: string[]) => void;
  unvoid: (ids: string[]) => void;
  toggleAttention: (t: Transaction) => void;
  openDrawer: (href: string) => void;
  navigate: (to: string) => void;
  startAssign: (t: Transaction) => void;
  lastClickedRef: React.MutableRefObject<string | null>;
};

function TransactionProductCell({ t }: { t: Transaction }) {
  return (
    <span className="flex min-w-0 items-center gap-2">
      <span className="flex min-w-0 flex-col">
        <span
          className={
            "truncate font-medium" + (t.voidedAt ? " line-through" : "")
          }
          title={t.product.name}
        >
          {t.product.name}
        </span>
        {t.originalProductName ? (
          <span
            className="truncate text-xs text-muted-foreground"
            title={[t.originalProductName, t.originalProductSetName]
              .filter(Boolean)
              .join(" · ")}
          >
            Was {t.originalProductName}
            {t.originalProductSetName ? ` · ${t.originalProductSetName}` : ""}
          </span>
        ) : null}
      </span>
      {t.needsAttention ? (
        <span role="img" aria-label="Needs attention" className="text-warning">
          <TriangleAlert aria-hidden className="size-4" />
        </span>
      ) : null}
      {t.voidedAt ? <Badge tone="outline">Voided</Badge> : null}
    </span>
  );
}

function TransactionRowActions({
  t,
  canEdit,
  isAdmin,
  undoAllowed,
  attentionPending,
  handlersRef,
}: {
  t: Transaction;
  canEdit: boolean;
  isAdmin: boolean;
  undoAllowed: boolean;
  attentionPending: boolean;
  handlersRef: React.MutableRefObject<ColumnHandlers>;
}) {
  const canEditActive = canEdit && !t.voidedAt;
  const canToggleAttention = canEditActive && (!t.needsAttention || isAdmin);
  const canRestore = Boolean(
    t.voidedAt && undoAllowed && t.voidReason !== "amended",
  );
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={"Actions for " + t.product.displayName}
        >
          <Ellipsis aria-hidden />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {canEditActive ? (
          <DropdownMenuItem
            onSelect={() =>
              handlersRef.current.openDrawer("/transactions/new?amend=" + t.id)
            }
          >
            Edit…
          </DropdownMenuItem>
        ) : null}
        {canEdit ? (
          <DropdownMenuItem
            onSelect={() =>
              handlersRef.current.openDrawer(
                "/transactions/new?duplicate=" + t.id,
              )
            }
          >
            Duplicate
          </DropdownMenuItem>
        ) : null}
        {canToggleAttention ? (
          <DropdownMenuItem
            disabled={attentionPending}
            onSelect={() => handlersRef.current.toggleAttention(t)}
          >
            {t.needsAttention ? "Solve attention flag" : "Flag for attention"}
          </DropdownMenuItem>
        ) : null}
        <DropdownMenuItem
          onSelect={() =>
            handlersRef.current.navigate(checkPriceHref(t.product.displayName))
          }
        >
          Check price
        </DropdownMenuItem>
        {canEditActive ? (
          <DropdownMenuItem
            destructive
            onSelect={() => handlersRef.current.requestVoid([t.id])}
          >
            Void
          </DropdownMenuItem>
        ) : null}
        {canRestore ? (
          <DropdownMenuItem onSelect={() => handlersRef.current.unvoid([t.id])}>
            Restore
          </DropdownMenuItem>
        ) : null}
        {isAdmin ? (
          <DropdownMenuItem
            onSelect={() =>
              handlersRef.current.navigate(
                "/settings/audit?entityType=transaction&entityId=" + t.id,
              )
            }
          >
            View history
          </DropdownMenuItem>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function buildTransactionColumns({
  canEdit,
  isAdmin,
  undoAllowed,
  allWhere,
  sumQty,
  sumTotal,
  total,
  isPlaceholderData,
  attentionPending,
  productWidth,
  marketLimits,
  handlersRef,
}: {
  canEdit: boolean;
  isAdmin: boolean;
  undoAllowed: boolean;
  allWhere: CounterpartyItem[];
  sumQty: number;
  sumTotal: number;
  total: number;
  isPlaceholderData: boolean;
  attentionPending: boolean;
  productWidth: number;
  marketLimits: MarketLimitsResponse | undefined;
  handlersRef: React.MutableRefObject<ColumnHandlers>;
}): ColumnDef<Transaction>[] {
  const whereOptions = (t: Transaction) => [
    { value: "", label: "—" },
    ...allWhere
      .filter((c) => c.kind === (t.type === "buy" ? "supplier" : "customer"))
      .map((c) => ({ value: c.id, label: c.name })),
  ];

  return [
    {
      id: "select",
      size: 44,
      enableSorting: false,
      enableHiding: false,
      meta: { sticky: true, label: "Select" },
      header: ({ table }) => (
        <Checkbox
          aria-label="Select all rows on this page"
          checked={
            table.getIsAllPageRowsSelected()
              ? true
              : table.getIsSomePageRowsSelected()
                ? "indeterminate"
                : false
          }
          disabled={
            isPlaceholderData ||
            !table.getRowModel().rows.some((r) => r.getCanSelect())
          }
          onCheckedChange={(v) => {
            table.toggleAllPageRowsSelected(v === true);
            handlersRef.current.lastClickedRef.current = null;
          }}
        />
      ),
      cell: ({ row, table }) => (
        <Checkbox
          aria-label={"Select " + row.original.product.displayName}
          checked={row.getIsSelected()}
          disabled={!row.getCanSelect() || isPlaceholderData}
          onClick={(event) => {
            event.preventDefault();
            if (!row.getCanSelect() || isPlaceholderData) return;
            const loaded = table.getRowModel().rows;
            const anchor = loaded.findIndex(
              (r) => r.id === handlersRef.current.lastClickedRef.current,
            );
            if (event.shiftKey && anchor >= 0) {
              const [a, b] = [
                Math.min(anchor, row.index),
                Math.max(anchor, row.index),
              ];
              table.setRowSelection((previous) => {
                const next = { ...previous };
                for (const item of loaded.slice(a, b + 1)) {
                  if (item.getCanSelect()) next[item.id] = true;
                }
                return next;
              });
            } else row.toggleSelected();
            handlersRef.current.lastClickedRef.current = row.id;
          }}
        />
      ),
    },
    {
      id: "product",
      accessorFn: (t) => t.product.displayName,
      header: "Product",
      size: productWidth,
      meta: { sticky: true, label: "Product" },
      cell: ({ row }) => <TransactionProductCell t={row.original} />,
      footer: () => (
        <span className="text-muted-foreground">Σ {total} rows</span>
      ),
    },
    {
      id: "occurredOn",
      accessorFn: (t) => t.occurredOn,
      header: "Date",
      size: 120,
      meta: {
        label: "Date",
        cellClassName: "tabular",
        edit: {
          kind: "date",
          getValue: (t) => t.occurredOn,
          validate: (text) =>
            /^\d{4}-\d{2}-\d{2}$/.test(text)
              ? null
              : "Date must be a date (YYYY-MM-DD).",
          commit: (t, text) =>
            handlersRef.current.amend(t, { occurredOn: text }),
        },
      },
      cell: ({ row }) => row.original.occurredOn,
    },
    {
      id: "createdAt",
      accessorFn: (t) => t.createdAt,
      header: "Added on",
      sortDescFirst: true,
      size: 180,
      meta: { label: "Added on", cellClassName: "tabular whitespace-nowrap" },
      cell: ({ row }) => formatDateTime(row.original.createdAt),
    },
    {
      id: "type",
      header: "Type",
      size: 80,
      enableSorting: false,
      meta: { label: "Type" },
      cell: ({ row }) =>
        row.original.type === "buy" ? (
          <Badge tone="buy">Buy</Badge>
        ) : (
          <Badge tone="sell">Sell</Badge>
        ),
    },
    {
      id: "where",
      accessorFn: (t) => t.counterparty?.name ?? "",
      header: "Where",
      size: 160,
      meta: {
        label: "Where",
        edit: {
          kind: "select",
          getValue: (t) => t.counterparty?.id ?? "",
          options: whereOptions,
          commit: (t, id) =>
            handlersRef.current.amend(
              t,
              { counterpartyId: id || null },
              allWhere.find((c) => c.id === id)?.name,
            ),
        },
      },
      cell: ({ row }) =>
        row.original.counterparty?.name ?? (
          <span className="text-muted-foreground">—</span>
        ),
    },
    {
      id: "set",
      header: "Set",
      size: 160,
      enableSorting: false,
      meta: { label: "Set" },
      cell: ({ row }) =>
        row.original.product.setName ?? row.original.product.category ?? "—",
    },
    {
      id: "variant",
      header: "Variant",
      size: 120,
      enableSorting: false,
      meta: {
        label: "Variant",
        edit: {
          kind: "select",
          getValue: (t) => t.product.variant,
          options: () => VARIANTS.map((v) => ({ value: v, label: v })),
          commit: (t, v) =>
            handlersRef.current.amend(t, { variant: v as Variant }),
        },
      },
      cell: ({ row }) => row.original.product.variant,
    },
    {
      id: "quantity",
      accessorFn: (t) => t.quantity,
      header: "Qty",
      size: 80,
      meta: {
        label: "Qty",
        align: "right",
        edit: {
          kind: "number",
          getValue: (t) => String(t.quantity),
          validate: validateQty,
          commit: (t, text) =>
            handlersRef.current.amend(t, { quantity: Number(text) }),
        },
      },
      cell: ({ row }) => row.original.quantity.toLocaleString("en-US"),
      footer: () => sumQty.toLocaleString("en-US"),
    },
    {
      id: "unitPrice",
      accessorFn: (t) => t.unitPrice,
      header: "Price/Item",
      size: 110,
      meta: {
        label: "Price/Item",
        align: "right",
        edit: {
          kind: "money",
          getValue: (t) => moneyInputText(t.unitPrice),
          validate: (text) => validateMoney(text),
          commit: (t, text) =>
            handlersRef.current.amend(t, {
              unitPrice: parseMoneyInput(text) ?? 0,
            }),
        },
      },
      cell: ({ row }) => formatMoney(row.original.unitPrice),
    },
    {
      id: "marketPrice",
      header: "Market",
      size: 110,
      enableSorting: false,
      meta: {
        label: "Market",
        align: "right",
        edit: {
          kind: "money",
          getValue: (t) => moneyInputText(t.marketPrice),
          validate: (text) => validateMoney(text, true),
          commit: (t, text) =>
            handlersRef.current.amend(t, {
              marketPrice: parseMoneyInput(text),
            }),
        },
      },
      cell: ({ row }) => formatMoney(row.original.marketPrice),
    },
    {
      id: "pct",
      header: "% of market",
      size: 110,
      enableSorting: false,
      meta: { label: "% of market", align: "right" },
      cell: ({ row }) => {
        const { type, unitPrice, marketPrice } = row.original;
        if (marketPrice === null || marketPrice <= 0) return "—";
        // No color until the limits arrive: a default could show the wrong one.
        const tone =
          marketLimits &&
          marketPercentTone(
            type,
            unitPrice,
            marketPrice,
            marketLimits[type].limits,
          );
        return (
          <span
            data-market-tone={tone}
            className={cn(
              "tabular inline-flex min-w-16 justify-end rounded px-2 py-1 font-medium",
              tone && "market-percent",
            )}
          >
            {formatPercent(unitPrice / marketPrice)}
          </span>
        );
      },
    },
    {
      id: "total",
      accessorFn: (t) => t.total,
      header: "Total",
      size: 120,
      meta: { label: "Total", align: "right" },
      cell: ({ row }) => <Money value={row.original.total} />,
      footer: () => formatMoney(sumTotal),
    },
    {
      id: "note",
      header: "Note",
      size: 200,
      enableSorting: false,
      meta: {
        label: "Note",
        edit: {
          kind: "text",
          maxLength: 1000,
          getValue: (t) => t.note,
          commit: (t, text) => handlersRef.current.amend(t, { note: text }),
        },
      },
      cell: ({ row }) =>
        row.original.note || <span className="text-muted-foreground">—</span>,
    },
    {
      id: "by",
      header: "By",
      size: 130,
      enableSorting: false,
      meta: { label: "By" },
      cell: ({ row }) =>
        isAdmin && !row.original.voidedAt ? (
          <Button
            variant="ghost"
            size="sm"
            aria-label={"Change By for " + row.original.product.displayName}
            onClick={() => handlersRef.current.startAssign(row.original)}
          >
            {row.original.createdBy?.displayName ?? "—"}
          </Button>
        ) : (
          (row.original.createdBy?.displayName ?? "—")
        ),
    },
    {
      id: "actions",
      header: () => <span className="sr-only">Actions</span>,
      size: 56,
      enableSorting: false,
      enableHiding: false,
      meta: { label: "Actions", align: "center" },
      cell: ({ row }) => (
        <TransactionRowActions
          t={row.original}
          canEdit={canEdit}
          isAdmin={isAdmin}
          undoAllowed={undoAllowed}
          attentionPending={attentionPending}
          handlersRef={handlersRef}
        />
      ),
    },
  ];
}

function isLedgerFiltered(query: QueryInput): boolean {
  return Boolean(
    query.type ||
      query.from ||
      query.to ||
      query.counterpartyId ||
      query.q ||
      query.includeVoided ||
      query.needsAttention,
  );
}

function TransactionsEmptyState({
  filtered,
  canEdit,
  isAdmin,
  onClearFilters,
  onNewBuy,
  onImport,
}: {
  filtered: boolean;
  canEdit: boolean;
  isAdmin: boolean;
  onClearFilters: () => void;
  onNewBuy: () => void;
  onImport: () => void;
}) {
  if (filtered) {
    return (
      <EmptyState
        title="No transactions match these filters."
        action={
          <Button variant="outline" onClick={onClearFilters}>
            Clear filters
          </Button>
        }
      />
    );
  }
  return (
    <EmptyState
      icon={ArrowLeftRight}
      title="No transactions yet. Log a buy to get started."
      action={
        <>
          {canEdit ? <Button onClick={onNewBuy}>New buy</Button> : null}
          {isAdmin ? (
            <Button variant="outline" onClick={onImport}>
              Import from sheet
            </Button>
          ) : null}
        </>
      }
    />
  );
}

function TransactionsFilterBar({
  params,
  typeValue,
  allWhere,
  searchResets,
  isAdmin,
  needsAttention,
  unresolvedCount,
  density,
  hideableColumns,
  onUpdate,
  onDensityChange,
}: {
  params: URLSearchParams;
  typeValue: TypeFilter;
  allWhere: CounterpartyItem[];
  searchResets: number;
  isAdmin: boolean;
  needsAttention: boolean;
  unresolvedCount: number | undefined;
  density: Density;
  hideableColumns: {
    id: string;
    label: string;
    isVisible: boolean;
    toggle: (visible: boolean) => void;
  }[];
  onUpdate: ReturnType<typeof useUrlState>[1];
  onDensityChange: (d: Density) => void;
}) {
  const showVoidedId = useId();
  return (
    <div
      role="toolbar"
      aria-label="Ledger filters"
      className="flex flex-wrap items-end gap-3 px-4 md:px-6 xl:px-8"
    >
      <SegmentedControl
        label="Transaction type"
        value={typeValue}
        onValueChange={(v) =>
          onUpdate({ type: v === "all" ? null : v, page: null })
        }
        options={[
          { value: "all", label: "All" },
          { value: "buy", label: "Buys" },
          { value: "sell", label: "Sells" },
        ]}
      />
      <div className="flex items-end gap-2">
        <Field label="From">
          <Input
            type="date"
            value={params.get("from") ?? ""}
            onChange={(e) =>
              onUpdate(
                { from: e.target.value || null, page: null },
                { replace: true },
              )
            }
            className="w-40"
          />
        </Field>
        <Field label="To">
          <Input
            type="date"
            value={params.get("to") ?? ""}
            onChange={(e) =>
              onUpdate(
                { to: e.target.value || null, page: null },
                { replace: true },
              )
            }
            className="w-40"
          />
        </Field>
      </div>
      <Field label="Where">
        <NativeSelect
          value={params.get("where") ?? ""}
          onChange={(e) =>
            onUpdate({ where: e.target.value || null, page: null })
          }
          className="w-48"
        >
          <option value="">Anywhere</option>
          {allWhere.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name} ({c.kind === "supplier" ? "supplier" : "customer"})
            </option>
          ))}
        </NativeSelect>
      </Field>
      <Field label="Search" className="min-w-0 flex-1 basis-48">
        <SearchBox
          key={searchResets}
          value={params.get("q") ?? ""}
          placeholder="Product, set or note"
          onSearch={(q) =>
            onUpdate({ q: q || null, page: null }, { replace: true })
          }
        />
      </Field>
      <label
        htmlFor={showVoidedId}
        className="flex h-10 items-center gap-2 text-base"
      >
        <Checkbox
          id={showVoidedId}
          checked={params.get("voided") === "1"}
          onCheckedChange={(v) => onUpdate({ voided: v === true, page: null })}
        />
        Show voided
      </label>
      {isAdmin ? (
        <Button
          variant={needsAttention ? "secondary" : "outline"}
          aria-pressed={needsAttention}
          onClick={() =>
            onUpdate({
              needsAttention: needsAttention ? null : "true",
              page: null,
            })
          }
        >
          <TriangleAlert aria-hidden /> Needs attention (
          {unresolvedCount ?? "…"})
        </Button>
      ) : null}
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="outline" aria-label="Columns and density">
            <Columns3 aria-hidden />{" "}
            <span className="hidden sm:inline">View</span>
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuLabel>Columns</DropdownMenuLabel>
          {hideableColumns.map((column) => (
            <DropdownMenuCheckboxItem
              key={column.id}
              checked={column.isVisible}
              onCheckedChange={(v) => column.toggle(v === true)}
              onSelect={(e) => e.preventDefault()}
            >
              {column.label}
            </DropdownMenuCheckboxItem>
          ))}
          <DropdownMenuSeparator />
          <DropdownMenuLabel>Density</DropdownMenuLabel>
          <DropdownMenuCheckboxItem
            checked={density === "comfortable"}
            onCheckedChange={() => onDensityChange("comfortable")}
          >
            <Rows3 aria-hidden /> Comfortable
          </DropdownMenuCheckboxItem>
          <DropdownMenuCheckboxItem
            checked={density === "compact"}
            onCheckedChange={() => onDensityChange("compact")}
          >
            <Rows3 aria-hidden /> Compact
          </DropdownMenuCheckboxItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}

function TransactionsPagination({
  total,
  page,
  pageSize,
  pageCount,
  onUpdate,
}: {
  total: number;
  page: number;
  pageSize: number;
  pageCount: number;
  onUpdate: ReturnType<typeof useUrlState>[1];
}) {
  const rowsSelectId = useId();
  return (
    <nav
      aria-label="Pagination"
      className="flex flex-wrap items-center justify-between gap-3 px-4 text-sm md:px-6 xl:px-8"
    >
      <span className="tabular text-muted-foreground">
        {total
          ? (page - 1) * pageSize +
            1 +
            "–" +
            Math.min(total, page * pageSize) +
            " of " +
            total.toLocaleString("en-US")
          : "0 rows"}
      </span>
      <div className="flex items-center gap-2">
        <label
          htmlFor={rowsSelectId}
          className="flex items-center gap-2 text-muted-foreground"
        >
          Rows
          <NativeSelect
            id={rowsSelectId}
            value={String(pageSize)}
            onChange={(e) =>
              onUpdate({
                pageSize:
                  e.target.value === String(PAGE_SIZE_DEFAULT)
                    ? null
                    : e.target.value,
                page: null,
              })
            }
            className="h-8 w-20"
          >
            {[25, 50, 100, 200].map((n) => (
              <option key={n}>{n}</option>
            ))}
          </NativeSelect>
        </label>
        <Button
          variant="outline"
          size="icon-sm"
          aria-label="Previous page"
          disabled={page <= 1}
          onClick={() => onUpdate({ page: page - 1 > 1 ? page - 1 : null })}
        >
          <ChevronLeft aria-hidden />
        </Button>
        <span className="tabular">
          Page {page} of {pageCount}
        </span>
        <Button
          variant="outline"
          size="icon-sm"
          aria-label="Next page"
          disabled={page >= pageCount}
          onClick={() => onUpdate({ page: page + 1 })}
        >
          <ChevronRight aria-hidden />
        </Button>
      </div>
    </nav>
  );
}

function AssignTransactionDialog({
  assigning,
  assigneeId,
  users,
  usersPending,
  usersError,
  saving,
  onAssigneeChange,
  onClose,
  onSave,
}: {
  assigning: Transaction | null;
  assigneeId: string;
  users: { id: string; displayName: string; disabledAt: string | null }[];
  usersPending: boolean;
  usersError: unknown;
  saving: boolean;
  onAssigneeChange: (id: string) => void;
  onClose: () => void;
  onSave: () => void;
}) {
  return (
    <Dialog
      open={!!assigning}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent className="max-w-sm">
        <DialogHeader>
          <DialogTitle>Change By</DialogTitle>
        </DialogHeader>
        <p className="text-sm text-muted-foreground">
          Entry-pay credit transfers to this person. Existing payments stay
          unchanged.
        </p>
        <Field label="By">
          <NativeSelect
            value={assigneeId}
            onChange={(event) => onAssigneeChange(event.target.value)}
            disabled={usersPending || saving}
          >
            <option value="" disabled>
              Choose a person
            </option>
            {users
              .filter((person) => !person.disabledAt)
              .map((person) => (
                <option key={person.id} value={person.id}>
                  {person.displayName}
                </option>
              ))}
          </NativeSelect>
        </Field>
        {usersError ? <p role="alert">{errorMessage(usersError)}</p> : null}
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button
            disabled={
              !assigneeId ||
              !!usersError ||
              saving ||
              assigneeId === assigning?.createdBy?.id
            }
            onClick={onSave}
          >
            {saving ? "Saving…" : "Save"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function transactionRowClassName(t: Transaction): string | undefined {
  if (t.voidedAt) return "text-muted-foreground [&_td]:bg-muted/40";
  if (t.needsAttention) return "[&_td]:bg-warning-soft";
  return undefined;
}

export default function TransactionsPage() {
  const [params, update] = useUrlState();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const openDrawer = useOpenDrawer();
  const { user, can } = useAuth();
  const canEdit = can("editor");
  const isAdmin = can("admin");
  const undoAllowed = canUnvoid(user?.role);
  const query = useMemo(() => ledgerQuery(params), [params]);
  const listKey = ["transactions", "list", query] as const;
  const [searchResets, setSearchResets] = useState(0);
  const [density, setDensityState] = useState<Density>(() =>
    readStorage<string>(DENSITY_KEY, "comfortable") === "compact"
      ? "compact"
      : "comfortable",
  );
  const [visibility, setVisibility] = useState<VisibilityState>(() =>
    readStorage<VisibilityState>(COLUMNS_KEY, { by: false }),
  );
  const [selection, setSelection] = useState<RowSelectionState>({});
  const [confirmBulkVoid, setConfirmBulkVoid] = useState<string[] | null>(null);
  const [bulkEdit, setBulkEdit] = useState<"where" | "date" | null>(null);
  const lastVoided = useRef<string[]>([]);
  const lastClicked = useRef<string | null>(null);
  const [assigning, setAssigning] = useState<Transaction | null>(null);
  const [assigneeId, setAssigneeId] = useState("");
  const selectionScope = JSON.stringify(query);
  useEffect(() => {
    if (selectionScope) {
      setSelection({});
      lastClicked.current = null;
    }
  }, [selectionScope]);

  const list = useQuery({
    queryKey: listKey,
    queryFn: ({ signal }) =>
      apiEnvelope("transactions.list", { query, signal }),
    placeholderData: keepPreviousData,
  });
  const suppliers = useQuery({
    queryKey: ["counterparties", "supplier"],
    queryFn: ({ signal }) =>
      api("counterparties.list", { query: { kind: "supplier" }, signal }),
  });
  const customers = useQuery({
    queryKey: ["counterparties", "customer"],
    queryFn: ({ signal }) =>
      api("counterparties.list", { query: { kind: "customer" }, signal }),
  });
  const users = useQuery({
    queryKey: ["users"],
    queryFn: ({ signal }) => api("users.list", { signal }),
    enabled: isAdmin,
  });
  const allWhere = useMemo(
    () => [...(suppliers.data ?? []), ...(customers.data ?? [])],
    [suppliers.data, customers.data],
  );

  const rows = useMemo(() => list.data?.data ?? [], [list.data]);
  const meta = list.data?.meta;
  const total = meta?.total ?? rows.length;
  const page = Number(query.page);
  const pageSize = Number(query.pageSize);
  const pageCount = Math.max(1, Math.ceil(total / pageSize));
  const sumQty =
    meta?.totals?.quantity ??
    rows.filter((r) => !r.voidedAt).reduce((s, r) => s + r.quantity, 0);
  const sumTotal =
    meta?.totals?.total ??
    rows.filter((r) => !r.voidedAt).reduce((s, r) => s + r.total, 0);

  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: ["transactions"] });
    void queryClient.invalidateQueries({ queryKey: ["inventory"] });
    void queryClient.invalidateQueries({ queryKey: ["dashboard"] });
  };

  const attention = useMutation({
    mutationFn: ({
      transaction,
      value,
    }: {
      transaction: Transaction;
      value: boolean;
    }) =>
      api("transactions.attention", {
        params: { id: transaction.id },
        body: { needsAttention: value },
      }),
    onSuccess: () => {
      invalidate();
      toast({ title: "Attention flag updated." });
    },
    onError: (error) => toast({ title: errorMessage(error), tone: "error" }),
  });
  const assignment = useMutation({
    mutationFn: ({ id, userId }: { id: string; userId: string }) =>
      api("transactions.assignment", { params: { id }, body: { userId } }),
    onSuccess: () => {
      setAssigning(null);
      invalidate();
      void queryClient.invalidateQueries({ queryKey: ["entry-pay"] });
      toast({ title: "Transaction attribution updated." });
    },
    onError: (error) => toast({ title: errorMessage(error), tone: "error" }),
  });

  const setRows = (fn: (rows: Transaction[]) => Transaction[]) =>
    queryClient.setQueryData(listKey, (old: typeof list.data) =>
      old ? { ...old, data: fn(old.data) } : old,
    );

  const amend = async (
    t: Transaction,
    patch: AmendPatch,
    counterpartyName?: string,
  ) => {
    const previous = queryClient.getQueryData(listKey);
    setRows((list) =>
      list.map((r) =>
        r.id === t.id ? patchedRow(t, patch, counterpartyName) : r,
      ),
    );
    try {
      const result = await api("transactions.amend", {
        params: { id: t.id },
        body: amendBody(t, patch),
      });
      setRows((list) =>
        list.map((r) => (r.id === t.id ? result.transaction : r)),
      );
      if (result.warnings?.length)
        toast({ title: result.warnings[0]!.message, tone: "warning" });
      invalidate();
    } catch (error) {
      queryClient.setQueryData(listKey, previous);
      const message = errorMessage(error);
      toast({ title: "Not saved. " + message, tone: "error" });
      throw new Error(message);
    }
  };

  const unvoid = useMutation({
    mutationFn: async (ids: string[]) => {
      for (const id of ids)
        await api("transactions.unvoid", { params: { id } });
    },
    onSuccess: (_d, ids) => {
      toast({
        title:
          ids.length === 1
            ? "Restored 1 transaction."
            : "Restored " + ids.length + " transactions.",
      });
      invalidate();
    },
    onError: (error) => {
      toast({ title: errorMessage(error), tone: "error" });
      invalidate();
    },
  });

  const voidRows = useMutation({
    mutationFn: async (ids: string[]) => {
      for (const id of ids)
        await api("transactions.void", { params: { id }, body: {} });
      return ids;
    },
    onMutate: (ids) => {
      if (!params.get("voided"))
        setRows((list) => list.filter((r) => !ids.includes(r.id)));
      setSelection({});
    },
    onSuccess: (ids) => {
      lastVoided.current = ids;
      toast({
        title:
          ids.length === 1
            ? "Voided 1 transaction."
            : "Voided " + ids.length + " transactions.",
        actions: undoAllowed
          ? [
              {
                label: "Undo",
                altText: "Undo void",
                onClick: () => unvoid.mutate(ids),
              },
            ]
          : undefined,
        duration: 10_000,
      });
      invalidate();
    },
    onError: (error) => {
      toast({ title: errorMessage(error), tone: "error" });
      invalidate();
    },
  });

  const requestVoid = (ids: string[]) => {
    if (!ids.length) return;
    if (ids.length > BULK_CONFIRM_OVER) setConfirmBulkVoid(ids);
    else voidRows.mutate(ids);
  };

  const handlersRef = useRef<ColumnHandlers>({} as ColumnHandlers);
  handlersRef.current = {
    amend,
    requestVoid,
    unvoid: (ids) => unvoid.mutate(ids),
    toggleAttention: (t) =>
      attention.mutate({ transaction: t, value: !t.needsAttention }),
    openDrawer,
    navigate,
    startAssign: (t) => {
      setAssigning(t);
      setAssigneeId(t.createdBy?.id ?? "");
    },
    lastClickedRef: lastClicked,
  };

  // The column is pinned, so on a phone it must leave room for the others.
  const productWidth = useIsMdUp() ? 320 : 240;
  const marketLimits = useMarketLimits().data;
  const columns = useMemo<ColumnDef<Transaction>[]>(
    () =>
      buildTransactionColumns({
        canEdit,
        isAdmin,
        undoAllowed,
        allWhere,
        sumQty,
        sumTotal,
        total,
        isPlaceholderData: list.isPlaceholderData,
        attentionPending: attention.isPending,
        productWidth,
        marketLimits,
        handlersRef,
      }),
    [
      canEdit,
      isAdmin,
      undoAllowed,
      allWhere,
      sumQty,
      sumTotal,
      total,
      list.isPlaceholderData,
      attention.isPending,
      productWidth,
      marketLimits,
    ],
  );

  const sorting = sortingFromParam(String(query.sort));
  const table = useReactTable({
    data: rows,
    columns,
    getRowId: (row) => row.id,
    getCoreRowModel: getCoreRowModel(),
    manualSorting: true,
    sortDescFirst: false,
    enableMultiSort: true,
    enableRowSelection: (row) => canEdit && !row.original.voidedAt,
    state: {
      sorting,
      rowSelection: selection,
      columnVisibility: canEdit ? visibility : { ...visibility, select: false },
    },
    onRowSelectionChange: setSelection,
    onColumnVisibilityChange: (updater) => {
      setVisibility((prev) => {
        const next = typeof updater === "function" ? updater(prev) : updater;
        writeStorage(COLUMNS_KEY, next);
        return next;
      });
    },
    onSortingChange: (updater) => {
      const next = typeof updater === "function" ? updater(sorting) : updater;
      // The API sorts by one field; the first (primary) sort wins.
      const first = next[0];
      const field = first ? SORT_COLUMN[first.id] : undefined;
      update({
        sort: field ? field + ":" + (first?.desc ? "desc" : "asc") : null,
        page: null,
      });
    },
  });

  const selectedRows = rows.filter((r) => selection[r.id] && !r.voidedAt);
  const selectedTotal = selectedRows.reduce((s, r) => s + r.total, 0);

  const exportHref = exportCsvUrl("transactions", {
    ...query,
    page: undefined,
    pageSize: undefined,
  });
  useHotkeys({
    e: () => window.location.assign(exportHref),
    ...(canEdit
      ? {
          "mod+a": () => {
            if (!list.isPlaceholderData) table.toggleAllPageRowsSelected(true);
          },
          "mod+backspace": () => requestVoid(selectedRows.map((r) => r.id)),
          "mod+z": () => {
            if (undoAllowed && lastVoided.current.length) {
              unvoid.mutate(lastVoided.current);
              lastVoided.current = [];
            }
          },
        }
      : {}),
  });

  const filtered = isLedgerFiltered(query);
  const clearFilters = () => {
    // A new box drops text typed but not searched yet.
    setSearchResets((n) => n + 1);
    update({
      type: null,
      from: null,
      to: null,
      where: null,
      q: null,
      voided: null,
      needsAttention: null,
      page: null,
    });
  };
  const setDensity = (d: Density) => {
    setDensityState(d);
    writeStorage(DENSITY_KEY, d);
  };
  const typeValue: TypeFilter =
    query.type === "buy" || query.type === "sell" ? query.type : "all";

  const hideableColumns = table
    .getAllLeafColumns()
    .filter((c) => c.getCanHide())
    .map((column) => ({
      id: column.id,
      label: column.columnDef.meta?.label ?? column.id,
      isVisible: column.getIsVisible(),
      toggle: (visible: boolean) => column.toggleVisibility(visible),
    }));

  const empty = (
    <TransactionsEmptyState
      filtered={filtered}
      canEdit={canEdit}
      isAdmin={isAdmin}
      onClearFilters={clearFilters}
      onNewBuy={() => openDrawer(newTransactionHref({ type: "buy" }))}
      onImport={() => navigate("/settings/import")}
    />
  );

  const applyBulkPatch = async (
    patchFor: (row: Transaction) => AmendPatch | null,
  ) => {
    setBulkEdit(null);
    let failed = 0;
    for (const row of selectedRows) {
      const patch = patchFor(row);
      if (!patch) continue;
      try {
        await amend(
          row,
          patch,
          allWhere.find((c) => c.id === patch.counterpartyId)?.name,
        );
      } catch {
        failed++;
      }
    }
    setSelection({});
    toast({
      title: failed
        ? "Updated with " + failed + " failures."
        : "Updated " + selectedRows.length + " transactions.",
      tone: failed ? "warning" : "success",
    });
  };

  return (
    <div className="flex flex-col gap-4 py-6">
      <div className="mx-auto w-full max-w-screen-2xl px-4 md:px-6 xl:px-8">
        <PageHeader
          title="Transactions"
          description="Buys and sells in one ledger. Edits keep the original as a voided row."
          actions={
            <Button variant="outline" asChild>
              <a href={exportHref} download>
                <Download aria-hidden /> Export CSV
              </a>
            </Button>
          }
        />
      </div>
      <TransactionsFilterBar
        params={params}
        typeValue={typeValue}
        allWhere={allWhere}
        searchResets={searchResets}
        isAdmin={isAdmin}
        needsAttention={!!query.needsAttention}
        unresolvedCount={meta?.unresolvedCount}
        density={density}
        hideableColumns={hideableColumns}
        onUpdate={update}
        onDensityChange={setDensity}
      />

      {list.error ? (
        <ErrorState
          title="Couldn't load transactions."
          body={errorMessage(list.error)}
          onRetry={() => void list.refetch()}
        />
      ) : (
        <div className="px-4 md:px-6 xl:px-8">
          <DataGrid
            table={table}
            label="Transactions"
            density={density}
            loading={list.isPending}
            footer
            canEdit={canEdit}
            empty={empty}
            className="max-h-[calc(100dvh-20rem)] min-h-64"
            rowClassName={(row) => transactionRowClassName(row.original)}
            onRowKey={(event, row) => {
              if (
                event.key === " " &&
                canEdit &&
                !list.isPlaceholderData &&
                row.getCanSelect() &&
                (event.target as HTMLElement).tagName === "TD"
              ) {
                event.preventDefault();
                row.toggleSelected();
                return true;
              }
              return false;
            }}
          />
        </div>
      )}

      <TransactionsPagination
        total={total}
        page={page}
        pageSize={pageSize}
        pageCount={pageCount}
        onUpdate={update}
      />

      {selectedRows.length ? (
        <BulkActionBar
          label={
            selectedRows.length +
            " selected · Total " +
            formatMoney(selectedTotal)
          }
        >
          <Button
            variant="ghost"
            size="sm"
            onClick={() => setBulkEdit("where")}
          >
            Change where
          </Button>
          <Button variant="ghost" size="sm" onClick={() => setBulkEdit("date")}>
            Change date
          </Button>
          <Button
            variant="ghost"
            size="sm"
            className="text-destructive"
            onClick={() => requestVoid(selectedRows.map((r) => r.id))}
          >
            Void
          </Button>
          <Button
            variant="ghost"
            size="sm"
            onClick={() =>
              downloadText(
                "transactions-selected.csv",
                transactionsCsv(selectedRows),
              )
            }
          >
            Export
          </Button>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              setSelection({});
              lastClicked.current = null;
            }}
          >
            Clear
          </Button>
        </BulkActionBar>
      ) : null}

      <AssignTransactionDialog
        assigning={assigning}
        assigneeId={assigneeId}
        users={users.data ?? []}
        usersPending={users.isPending}
        usersError={users.error}
        saving={assignment.isPending}
        onAssigneeChange={setAssigneeId}
        onClose={() => setAssigning(null)}
        onSave={() => {
          if (assigning)
            assignment.mutate({ id: assigning.id, userId: assigneeId });
        }}
      />
      <ConfirmDialog
        open={!!confirmBulkVoid}
        onOpenChange={(open) => (open ? undefined : setConfirmBulkVoid(null))}
        title={"Void " + (confirmBulkVoid?.length ?? 0) + " transactions?"}
        description="They stay in the ledger as voided and stop counting toward inventory."
        confirmLabel="Void"
        destructive
        onConfirm={() => {
          if (confirmBulkVoid) voidRows.mutate(confirmBulkVoid);
          setConfirmBulkVoid(null);
        }}
      />
      <BulkEditDialog
        mode={bulkEdit}
        rows={selectedRows}
        whereOptions={allWhere}
        onClose={() => setBulkEdit(null)}
        onApply={applyBulkPatch}
      />
    </div>
  );
}

interface BulkEditDialogProps {
  mode: "where" | "date" | null;
  rows: Transaction[];
  whereOptions: CounterpartyItem[];
  onClose: () => void;
  onApply: (patchFor: (row: Transaction) => AmendPatch | null) => void;
}

function BulkEditBody({
  mode,
  kind,
  date,
  whereId,
  whereOptions,
  onDateChange,
  onWhereChange,
}: {
  mode: "where" | "date" | null;
  kind: "supplier" | "customer" | null;
  date: string;
  whereId: string;
  whereOptions: CounterpartyItem[];
  onDateChange: (value: string) => void;
  onWhereChange: (value: string) => void;
}) {
  if (mode === "date") {
    return (
      <Field label="Date">
        <Input
          type="date"
          value={date}
          onChange={(e) => onDateChange(e.target.value)}
        />
      </Field>
    );
  }
  if (!kind) {
    return (
      <p className="text-base text-muted-foreground">
        Select only buys or only sells to change where: suppliers and customers
        are separate lists.
      </p>
    );
  }
  return (
    <Field label={kind === "supplier" ? "Supplier" : "Customer / Platform"}>
      <NativeSelect
        value={whereId}
        onChange={(e) => onWhereChange(e.target.value)}
      >
        <option value="">—</option>
        {whereOptions
          .filter((c) => c.kind === kind)
          .map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
      </NativeSelect>
    </Field>
  );
}

function bulkEditKind(rows: Transaction[]): "supplier" | "customer" | null {
  const types = new Set(rows.map((r) => r.type));
  if (types.size !== 1) return null;
  return rows[0]?.type === "buy" ? "supplier" : "customer";
}

function BulkEditDialog({
  mode,
  rows,
  whereOptions,
  onClose,
  onApply,
}: BulkEditDialogProps) {
  const [date, setDate] = useState("");
  const [whereId, setWhereId] = useState("");
  const kind = bulkEditKind(rows);
  const apply = () =>
    onApply((row) => {
      if (mode === "date") return { occurredOn: date };
      return row.counterparty?.id === whereId
        ? null
        : { counterpartyId: whereId || null };
    });

  return (
    <Dialog
      open={!!mode}
      onOpenChange={(open) => (open ? undefined : onClose())}
    >
      <DialogContent className="max-w-sm">
        <DialogHeader>
          <DialogTitle>
            {mode === "date" ? "Change date" : "Change where"}
          </DialogTitle>
        </DialogHeader>
        <BulkEditBody
          mode={mode}
          kind={kind}
          date={date}
          whereId={whereId}
          whereOptions={whereOptions}
          onDateChange={setDate}
          onWhereChange={setWhereId}
        />
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button disabled={mode === "date" ? !date : !kind} onClick={apply}>
            Apply to {rows.length}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
