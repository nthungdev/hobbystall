import { priceAsOfLine } from "@hobbystall/shared";
import { useQuery } from "@tanstack/react-query";
import { ArrowDownRight, ArrowUpRight, Minus } from "lucide-react";
import { lazy, type ReactNode, Suspense, useEffect } from "react";
import { Link } from "react-router-dom";
import { useAuth } from "@/components/auth/auth-provider";
import { Money } from "@/components/money";
import { EmptyState, ErrorState, PageHeader } from "@/components/states";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { Skeleton } from "@/components/ui/skeleton";
import { api, isApiError } from "@/lib/api-client";
import {
  formatMoney,
  formatPercent,
  formatQty,
  formatSignedMoney,
  relativeTime,
} from "@/lib/format";
import { newTransactionHref, useOpenDrawer } from "@/lib/navigation";
import { useUrlState } from "@/lib/url-state";
import { cn } from "@/lib/utils";
import {
  daysBetween,
  PERIOD_LABELS,
  PERIODS,
  type Period,
  periodRange,
  type Range,
} from "./period";

// The chart library is most of this page's code, so the figures and lists do not wait for it.
const loadProfitChart = () => import("./profit-chart");
const ProfitChart = lazy(() =>
  loadProfitChart().catch(() => ({ default: ChartUnavailable })),
);

const LOAD_FAILED_MESSAGE = "Couldn't load this panel.";
const CHANGE_DATES_MESSAGE = "Change the dates to see this panel.";

/** The API refused the dates, so a retry cannot help. The date fields show the reason. */
function isRefusedPeriod(error: unknown): boolean {
  return isApiError(error) && error.code === "VALIDATION_ERROR";
}

/** The API's reason for refusing the dates, at the field it names. */
function periodFieldErrors(error: unknown): { from?: string; to?: string } {
  if (!(isApiError(error) && isRefusedPeriod(error))) return {};
  return error.fields?.to && !error.fields.from
    ? { to: error.message }
    : { from: error.message };
}

/** Shown when the chart code can't be downloaded, so the rest of the dashboard stays up. */
function ChartUnavailable() {
  return (
    <ErrorState
      title="Couldn't load the chart."
      body="Reload the page to try again."
    />
  );
}

function KpiTile({
  title,
  loading,
  value,
  sub,
  error,
  onRetry,
}: {
  title: string;
  loading: boolean;
  value: ReactNode;
  sub: ReactNode;
  error: unknown;
  onRetry: () => void;
}) {
  const refused = isRefusedPeriod(error);
  return (
    <Card className="flex min-h-[112px] flex-col gap-1 p-4">
      <h2 className="text-sm font-medium text-muted-foreground">{title}</h2>
      {error ? (
        <div className="flex items-center gap-2 text-sm text-destructive">
          {refused ? CHANGE_DATES_MESSAGE : LOAD_FAILED_MESSAGE}
          {refused ? null : (
            <Button variant="outline" size="sm" onClick={onRetry}>
              Retry
            </Button>
          )}
        </div>
      ) : loading ? (
        <div aria-hidden className="flex flex-col gap-2 pt-1">
          <Skeleton className="h-8 w-32" />
          <Skeleton className="h-3.5 w-40" />
        </div>
      ) : (
        <>
          <p className="tabular text-3xl font-semibold tracking-tight">
            {value}
          </p>
          <div className="text-xs text-muted-foreground">{sub}</div>
        </>
      )}
    </Card>
  );
}

function Delta({ value, previous }: { value: number; previous: number }) {
  const diff = value - previous;
  const Icon = diff > 0 ? ArrowUpRight : diff < 0 ? ArrowDownRight : Minus;
  return (
    <span
      className={cn(
        "tabular inline-flex items-center gap-0.5",
        diff > 0 ? "text-gain" : diff < 0 ? "text-loss" : null,
      )}
    >
      <Icon className="size-3.5" aria-hidden />
      {formatSignedMoney(diff)} vs previous period
    </span>
  );
}

function PanelError({
  error,
  onRetry,
}: {
  error?: unknown;
  onRetry: () => void;
}) {
  return isRefusedPeriod(error) ? (
    <ErrorState title={CHANGE_DATES_MESSAGE} />
  ) : (
    <ErrorState title={LOAD_FAILED_MESSAGE} onRetry={onRetry} />
  );
}

interface ActivityItem {
  id: string;
  kind: "buy" | "sell" | "convert";
  at: string;
  label: string;
  detail: string;
  total: number;
  by: string | undefined;
  href: string;
}

const ACTIVITY_LABEL = {
  buy: "Buy",
  sell: "Sell",
  convert: "Convert",
} as const;

type DashboardSummary = Awaited<ReturnType<typeof api<"dashboard.summary">>>;
type LowStockItem = Awaited<ReturnType<typeof api<"inventory.list">>>[number];

function buildRecentActivity(
  transactions:
    | Awaited<ReturnType<typeof api<"transactions.list">>>
    | undefined,
  conversions: Awaited<ReturnType<typeof api<"conversions.list">>> | undefined,
): ActivityItem[] {
  return [
    ...(transactions ?? []).map((t) => ({
      id: t.id,
      kind: t.type,
      at: t.createdAt,
      label: t.product.displayName,
      detail: `${t.quantity} × ${formatMoney(t.unitPrice)}`,
      total: t.total,
      by: t.createdBy?.displayName,
      href: `/transactions?q=${encodeURIComponent(t.product.name)}`,
    })),
    ...(conversions ?? []).map((c) => ({
      id: c.id,
      kind: "convert" as const,
      at: c.createdAt,
      label: c.fromProduct.displayName,
      detail: `${c.fromQty} → ${c.lines.map((l) => `${l.toQty} ${l.product.displayName}`).join(", ")}`,
      total: c.lines.reduce((sum, l) => sum + l.costTransferred, 0),
      by: c.createdBy?.displayName,
      href: "/conversions",
    })),
  ]
    .sort((a, b) => b.at.localeCompare(a.at))
    .slice(0, 10);
}

function DashboardKpiSection({
  summary,
  isPending,
  error,
  onRetry,
}: {
  summary: DashboardSummary | undefined;
  isPending: boolean;
  error: unknown;
  onRetry: () => void;
}) {
  return (
    <section
      aria-label="Key figures"
      className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4 [&>*]:min-w-0"
    >
      <KpiTile
        title="Inventory value (cost)"
        loading={isPending}
        error={error}
        onRetry={onRetry}
        value={formatMoney(summary?.inventoryValue)}
        sub={
          summary
            ? `${formatQty(summary.itemCount)} items · ${formatQty(summary.unitCount)} units`
            : null
        }
      />
      <KpiTile
        title="Value at market"
        loading={isPending}
        error={error}
        onRetry={onRetry}
        value={formatMoney(summary?.marketValue)}
        sub={
          summary ? (
            <span className="flex flex-col">
              <span>
                Unrealized <Money value={summary.unrealizedPnl} signed />
              </span>
              <span>{priceAsOfLine(summary.pricesAsOf) ?? ""}</span>
            </span>
          ) : null
        }
      />
      <KpiTile
        title="Period P&L"
        loading={isPending}
        error={error}
        onRetry={onRetry}
        value={<Money value={summary?.periodProfit} signed />}
        sub={
          summary ? (
            <span className="flex flex-col">
              <span>Margin {formatPercent(summary.periodMargin)}</span>
              <Delta
                value={summary.periodProfit}
                previous={summary.previousPeriodProfit}
              />
            </span>
          ) : null
        }
      />
      <KpiTile
        title="Revenue / Spend"
        loading={isPending}
        error={error}
        onRetry={onRetry}
        value={
          <span className="text-2xl">
            {formatMoney(summary?.revenue)}{" "}
            <span className="text-muted-foreground">/</span>{" "}
            {formatMoney(summary?.spend)}
          </span>
        }
        sub={
          summary
            ? `${summary.sellCount} sells · ${summary.buyCount} buys`
            : null
        }
      />
    </section>
  );
}

function RecentActivityCard({
  activity,
  loading,
  hasError,
  canEdit,
  onRetry,
  onNewBuy,
}: {
  activity: ActivityItem[];
  loading: boolean;
  hasError: boolean;
  canEdit: boolean;
  onRetry: () => void;
  onNewBuy: () => void;
}) {
  let body: ReactNode;
  if (hasError) {
    body = <PanelError onRetry={onRetry} />;
  } else if (loading) {
    body = (
      <ul aria-hidden>
        {Array.from({ length: 6 }, (_, i) => (
          <li key={i} className="flex h-14 items-center gap-3 border-b px-4">
            <Skeleton className="h-5 w-12" />
            <Skeleton className="h-4 flex-1" />
            <Skeleton className="h-4 w-16" />
          </li>
        ))}
      </ul>
    );
  } else if (activity.length) {
    body = (
      <ul>
        {activity.map((a) => (
          <li key={a.kind + a.id} className="border-b last:border-b-0">
            <Link
              to={a.href}
              className="flex min-h-14 items-center gap-3 px-4 py-2 hover:bg-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
            >
              <Badge tone={a.kind} className="w-16 justify-center">
                {ACTIVITY_LABEL[a.kind]}
              </Badge>
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="truncate font-medium">{a.label}</span>
                <span className="truncate text-xs text-muted-foreground">
                  {a.detail} · {relativeTime(a.at)}
                  {a.by ? ` · ${a.by}` : ""}
                </span>
              </span>
              <Money value={a.total} className="shrink-0 font-medium" />
            </Link>
          </li>
        ))}
      </ul>
    );
  } else {
    body = (
      <EmptyState
        title="No activity yet. Log your first buy."
        action={canEdit ? <Button onClick={onNewBuy}>New buy</Button> : null}
      />
    );
  }
  return (
    <Card className="lg:col-span-2">
      <CardHeader>
        <CardTitle>Recent activity</CardTitle>
      </CardHeader>
      {body}
    </Card>
  );
}

function LowStockCard({
  rows,
  loading,
  hasError,
  canEdit,
  onRetry,
  onRestock,
}: {
  rows: LowStockItem[] | undefined;
  loading: boolean;
  hasError: boolean;
  canEdit: boolean;
  onRetry: () => void;
  onRestock: (productId: string) => void;
}) {
  let body: ReactNode;
  if (hasError) {
    body = <PanelError onRetry={onRetry} />;
  } else if (loading) {
    body = (
      <ul aria-hidden>
        {Array.from({ length: 5 }, (_, i) => (
          <li key={i} className="flex h-14 items-center gap-3 border-b px-4">
            <Skeleton className="h-4 flex-1" />
            <Skeleton className="h-8 w-20" />
          </li>
        ))}
      </ul>
    );
  } else if (rows?.length) {
    body = (
      <ul>
        {rows.map((r) => (
          <li
            key={r.productId}
            className="flex min-h-14 items-center gap-3 border-b px-4 py-2 last:border-b-0"
          >
            <span className="flex min-w-0 flex-1 flex-col">
              <Link
                to={`/catalog/${r.productId}`}
                className="truncate font-medium hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                {r.name}
              </Link>
              <span
                className={cn(
                  "tabular text-xs",
                  r.inStock < 0 ? "text-loss" : "text-muted-foreground",
                )}
              >
                {formatQty(r.inStock)} in stock · alert at {r.lowStockThreshold}
              </span>
            </span>
            {canEdit ? (
              <Button
                variant="outline"
                size="sm"
                onClick={() => onRestock(r.productId)}
              >
                Restock
              </Button>
            ) : null}
          </li>
        ))}
      </ul>
    );
  } else {
    body = <EmptyState title="Nothing is running low." />;
  }
  return (
    <Card>
      <CardHeader>
        <CardTitle>Low stock</CardTitle>
      </CardHeader>
      {body}
    </Card>
  );
}

function PeriodControls({
  period,
  range,
  errors,
  onUpdate,
}: {
  period: Period;
  range: Range;
  errors: { from?: string; to?: string };
  onUpdate: ReturnType<typeof useUrlState>[1];
}) {
  return (
    <div className="flex flex-wrap items-start gap-3">
      <SegmentedControl
        // Level with the date inputs, which have a label above and may have an error below.
        className={period === "custom" ? "sm:mt-[1.625rem]" : undefined}
        label="Period"
        value={period}
        onValueChange={(v) =>
          onUpdate({
            period: v === "mtd" ? null : v,
            ...(v === "custom" ? {} : { from: null, to: null }),
          })
        }
        options={PERIODS.map((p) => ({ value: p, label: PERIOD_LABELS[p] }))}
      />
      {period === "custom" ? (
        <div className="flex items-start gap-2">
          <Field label="From" error={errors.from} className="w-40">
            <Input
              type="date"
              value={range.from}
              onChange={(e) =>
                onUpdate({ from: e.target.value || null }, { replace: true })
              }
              className="w-40"
            />
          </Field>
          <Field label="To" error={errors.to} className="w-40">
            <Input
              type="date"
              value={range.to}
              onChange={(e) =>
                onUpdate({ to: e.target.value || null }, { replace: true })
              }
              className="w-40"
            />
          </Field>
        </div>
      ) : null}
    </div>
  );
}

export default function DashboardPage() {
  const [params, update] = useUrlState();
  const openDrawer = useOpenDrawer();
  const { can } = useAuth();
  const canEdit = can("editor");
  const periodParam = params.get("period");
  const period: Period = (PERIODS as readonly string[]).includes(
    periodParam ?? "",
  )
    ? (periodParam as Period)
    : "mtd";
  const range = periodRange(period, new Date(), {
    from: params.get("from") ?? undefined,
    to: params.get("to") ?? undefined,
  });
  const bucket = daysBetween(range) <= 92 ? "week" : "month";
  useEffect(() => {
    // Fetch the chart code while its data loads.
    loadProfitChart().catch(() => undefined);
  }, []);

  const summary = useQuery({
    queryKey: ["dashboard", "summary", range],
    queryFn: ({ signal }) =>
      api("dashboard.summary", { query: { ...range }, signal }),
  });
  const series = useQuery({
    queryKey: ["dashboard", "timeseries", range, bucket],
    queryFn: ({ signal }) =>
      api("dashboard.timeseries", { query: { ...range, bucket }, signal }),
  });
  const recentTx = useQuery({
    queryKey: ["transactions", "recent"],
    queryFn: ({ signal }) =>
      api("transactions.list", {
        query: { pageSize: 10, sort: "createdAt:desc" },
        signal,
      }),
  });
  const recentConv = useQuery({
    queryKey: ["conversions", "recent"],
    queryFn: ({ signal }) =>
      api("conversions.list", {
        query: { pageSize: 10, sort: "createdAt:desc" },
        signal,
      }),
  });
  const lowStock = useQuery({
    queryKey: ["inventory", "low"],
    queryFn: ({ signal }) =>
      api("inventory.list", {
        query: { stock: "low", sort: "inStock:asc", pageSize: 10 },
        signal,
      }),
  });

  const activity = buildRecentActivity(recentTx.data, recentConv.data);
  const periodErrors = periodFieldErrors(summary.error ?? series.error);

  return (
    <div className="mx-auto flex max-w-screen-2xl flex-col gap-6 px-4 py-6 md:px-6 xl:px-8">
      <PageHeader
        title="Dashboard"
        description={`Period ${range.from} to ${range.to}. Profit uses the current average buy cost, so past periods can change.`}
      />
      <PeriodControls
        period={period}
        range={range}
        errors={periodErrors}
        onUpdate={update}
      />

      <DashboardKpiSection
        summary={summary.data}
        isPending={summary.isPending}
        error={summary.error}
        onRetry={() => void summary.refetch()}
      />

      <Card>
        <CardHeader>
          <CardTitle>Profit and loss by {bucket}</CardTitle>
        </CardHeader>
        <CardContent>
          <div className="h-72 w-full">
            {series.error ? (
              <PanelError
                error={series.error}
                onRetry={() => void series.refetch()}
              />
            ) : series.isPending ? (
              <Skeleton className="size-full" />
            ) : !series.data.length ? (
              <EmptyState title="No buys or sells in this period." />
            ) : (
              <Suspense fallback={<Skeleton className="size-full" />}>
                <ProfitChart data={series.data} bucket={bucket} />
              </Suspense>
            )}
          </div>
        </CardContent>
      </Card>

      <div className="grid gap-4 lg:grid-cols-3 [&>*]:min-w-0">
        <RecentActivityCard
          activity={activity}
          loading={recentTx.isPending || recentConv.isPending}
          hasError={Boolean(recentTx.error || recentConv.error)}
          canEdit={canEdit}
          onRetry={() => {
            void recentTx.refetch();
            void recentConv.refetch();
          }}
          onNewBuy={() => openDrawer(newTransactionHref({ type: "buy" }))}
        />
        <LowStockCard
          rows={lowStock.data}
          loading={lowStock.isPending}
          hasError={Boolean(lowStock.error)}
          canEdit={canEdit}
          onRetry={() => void lowStock.refetch()}
          onRestock={(productId) =>
            openDrawer(newTransactionHref({ type: "buy", productId }))
          }
        />
      </div>
    </div>
  );
}
