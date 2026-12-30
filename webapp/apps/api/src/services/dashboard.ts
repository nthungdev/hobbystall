import type {
  DashboardSummary,
  dashboardSummaryQuerySchema,
  dashboardTimeseriesQuerySchema,
  dashboardTopProductsQuerySchema,
  TimeseriesPoint,
  TopProduct,
} from "@hobbystall/shared";
import { sql } from "drizzle-orm";
import { z } from "zod";
import type { Executor } from "../db/client";
import { addDays, daySpan, monthBounds } from "../lib/dates";
import { validationError } from "../lib/errors";

/** The first day the API accepts; Postgres has no year 0. */
const FIRST_DAY = "0001-01-01";

export interface Period {
  from: string;
  to: string;
}

/** Explicit bounds, defaulting to the current month (in APP_TIMEZONE) like the MTD tile. */
export function resolvePeriod(
  query: { from?: string | undefined; to?: string | undefined },
  today: string,
): Period {
  const month = monthBounds(today);
  const from =
    query.from ?? (query.to ? monthBounds(query.to).from : month.from);
  const to = query.to ?? (query.from ? addDays(from, 30) : month.to);
  if (from > to) throw validationError("From must be on or before To.", "from");
  if (daySpan(from, to) > 3660)
    throw validationError("Range cannot exceed 10 years.", "from");
  return { from, to };
}

const numeric = z
  .union([z.string(), z.number()])
  .nullable()
  .transform((v) => (v === null ? 0 : Number(v)));

const holdingsRow = z.object({
  inventory_value: numeric,
  item_count: numeric,
  unit_count: numeric,
  market_value: numeric,
  unrealized_pnl: numeric,
  items_without_market_price: numeric,
  prices_as_of: z.union([z.date(), z.string()]).nullable(),
});

const periodRow = z.object({
  revenue: numeric,
  profit: numeric,
  sell_count: numeric,
  spend: numeric,
  buy_count: numeric,
});

async function periodTotals(
  db: Executor,
  period: Period,
): Promise<z.output<typeof periodRow>> {
  const result = await db.execute(sql`
    select
      coalesce(sum(t.total) filter (where t.type = 'sell'), 0) as revenue,
      coalesce(sum(t.total - t.quantity * coalesce(s.avg_buy_cost, 0)) filter (where t.type = 'sell'), 0) as profit,
      count(*) filter (where t.type = 'sell') as sell_count,
      coalesce(sum(t.total) filter (where t.type = 'buy'), 0) as spend,
      count(*) filter (where t.type = 'buy') as buy_count
    from transactions t
    left join inventory_summary s on s.product_id = t.product_id
    where t.voided_at is null and t.occurred_on between ${period.from} and ${period.to}`);
  return periodRow.parse(result.rows[0]);
}

type SummaryQuery = z.output<typeof dashboardSummaryQuerySchema>;

/** KPI tiles. Profit uses the current all-time avg buy cost, as the sheet did, so past periods can shift. */
export async function dashboardSummary(
  db: Executor,
  query: SummaryQuery,
  today: string,
): Promise<DashboardSummary> {
  const period = resolvePeriod(query, today);
  const span = daySpan(period.from, period.to);
  if (daySpan(FIRST_DAY, period.from) <= span)
    throw validationError(
      "From is too early to compare with the period before it.",
      "from",
    );
  const previous = {
    from: addDays(period.from, -span),
    to: addDays(period.from, -1),
  };
  const [holdingsResult, current, prior] = await Promise.all([
    db.execute(sql`
      select
        coalesce(sum(s.inventory_value), 0) as inventory_value,
        count(*) as item_count,
        coalesce(sum(s.in_stock), 0) as unit_count,
        coalesce(sum(s.in_stock * p.market_price), 0) as market_value,
        coalesce(sum(s.in_stock * p.market_price - s.inventory_value) filter (where p.market_price is not null), 0) as unrealized_pnl,
        count(*) filter (where p.market_price is null) as items_without_market_price,
        min(p.market_price_at) filter (where p.market_price is not null) as prices_as_of
      from inventory_summary s join products p on p.id = s.product_id
      where s.in_stock > 0`),
    periodTotals(db, period),
    periodTotals(db, previous),
  ]);
  const holdings = holdingsRow.parse(holdingsResult.rows[0]);
  const asOf =
    holdings.prices_as_of === null
      ? null
      : new Date(holdings.prices_as_of).toISOString();
  return {
    from: period.from,
    to: period.to,
    inventoryValue: holdings.inventory_value,
    itemCount: holdings.item_count,
    unitCount: holdings.unit_count,
    marketValue: holdings.market_value,
    unrealizedPnl: holdings.unrealized_pnl,
    itemsWithoutMarketPrice: holdings.items_without_market_price,
    pricesAsOf: asOf,
    periodProfit: current.profit,
    periodMargin: current.revenue > 0 ? current.profit / current.revenue : 0,
    previousPeriodProfit: prior.profit,
    revenue: current.revenue,
    spend: current.spend,
    sellCount: current.sell_count,
    buyCount: current.buy_count,
  };
}

const pointRow = z.object({
  bucket_start: z.union([z.string(), z.date()]),
  revenue: numeric,
  spend: numeric,
  profit: numeric,
});

type TimeseriesQuery = z.output<typeof dashboardTimeseriesQuerySchema>;

/** Revenue, spend and realized profit per week (ISO, Monday) or month, empty buckets included. */
export async function dashboardTimeseries(
  db: Executor,
  query: TimeseriesQuery,
  today: string,
): Promise<TimeseriesPoint[]> {
  const period = resolvePeriod(query, today);
  const unit = query.bucket === "week" ? sql.raw(`'week'`) : sql.raw(`'month'`);
  const step =
    query.bucket === "week"
      ? sql.raw(`interval '1 week'`)
      : sql.raw(`interval '1 month'`);
  const result = await db.execute(sql`
    with buckets as (
      select generate_series(date_trunc(${unit}, ${period.from}::date), ${period.to}::date, ${step})::date as bucket_start
    ),
    agg as (
      select date_trunc(${unit}, t.occurred_on)::date as bucket_start,
        coalesce(sum(t.total) filter (where t.type = 'sell'), 0) as revenue,
        coalesce(sum(t.total) filter (where t.type = 'buy'), 0) as spend,
        coalesce(sum(t.total - t.quantity * coalesce(s.avg_buy_cost, 0)) filter (where t.type = 'sell'), 0) as profit
      from transactions t
      left join inventory_summary s on s.product_id = t.product_id
      where t.voided_at is null and t.occurred_on between ${period.from} and ${period.to}
      group by 1
    )
    select to_char(b.bucket_start, 'YYYY-MM-DD') as bucket_start, coalesce(a.revenue, 0) as revenue,
           coalesce(a.spend, 0) as spend, coalesce(a.profit, 0) as profit
    from buckets b left join agg a on a.bucket_start = b.bucket_start
    order by b.bucket_start`);
  return z
    .array(pointRow)
    .parse(result.rows)
    .map((r) => ({
      bucketStart: String(r.bucket_start),
      revenue: r.revenue,
      spend: r.spend,
      profit: r.profit,
    }));
}

const topRow = z.object({
  product_id: z.string(),
  name: z.string(),
  value: numeric,
});

type TopProductsQuery = z.output<typeof dashboardTopProductsQuerySchema>;

export async function dashboardTopProducts(
  db: Executor,
  query: TopProductsQuery,
  today: string,
): Promise<TopProduct[]> {
  let result: Awaited<ReturnType<Executor["execute"]>>;
  if (query.metric === "value") {
    result = await db.execute(sql`
      select s.product_id, s.name, s.inventory_value as value
      from inventory_summary s where s.in_stock > 0
      order by s.inventory_value desc, s.name limit ${query.limit}`);
  } else {
    const period = resolvePeriod(query, today);
    const value =
      query.metric === "revenue"
        ? sql`sum(t.total)`
        : sql`sum(t.total - t.quantity * coalesce(s.avg_buy_cost, 0))`;
    result = await db.execute(sql`
      select p.id as product_id, p.display_name as name, ${value} as value
      from transactions t
      join products p on p.id = t.product_id
      left join inventory_summary s on s.product_id = t.product_id
      where t.voided_at is null and t.type = 'sell' and t.occurred_on between ${period.from} and ${period.to}
      group by p.id, p.display_name
      order by value desc, p.display_name limit ${query.limit}`);
  }
  return z
    .array(topRow)
    .parse(result.rows)
    .map((r) => ({ productId: r.product_id, name: r.name, value: r.value }));
}
