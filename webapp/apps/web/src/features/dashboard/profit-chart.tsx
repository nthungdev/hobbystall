import type { TimeseriesPoint } from "@hobbystall/shared";
import {
  Bar,
  CartesianGrid,
  Tooltip as ChartTooltip,
  ComposedChart,
  Legend,
  Line,
  ResponsiveContainer,
  XAxis,
  YAxis,
} from "recharts";
import { useTokenColors } from "@/hooks/use-token-colors";
import { formatMoney } from "@/lib/format";

const barHeight = (value: unknown) => (Number(value) > 0 ? 2 : 0);

/** Revenue, spend and profit per bucket. Its own module so recharts loads apart from the dashboard. */
export default function ProfitChart({
  data,
  bucket,
}: {
  data: TimeseriesPoint[];
  bucket: "week" | "month";
}) {
  const [
    revenueColor,
    spendColor,
    profitColor,
    gridColor,
    axisColor,
    textColor,
    cardColor,
  ] = useTokenColors([
    "buy",
    "sell",
    "primary",
    "border",
    "input",
    "muted-foreground",
    "card",
  ]);
  return (
    <figure
      className="size-full"
      aria-label={"Revenue, spend and profit by " + bucket}
    >
      <ResponsiveContainer width="100%" height="100%">
        <ComposedChart
          data={data}
          margin={{ top: 8, right: 8, bottom: 0, left: 8 }}
        >
          <CartesianGrid
            stroke={gridColor}
            strokeDasharray="3 3"
            vertical={false}
          />
          <XAxis
            dataKey="bucketStart"
            tick={{ fill: textColor, fontSize: 12 }}
            stroke={axisColor}
          />
          <YAxis
            tick={{ fill: textColor, fontSize: 12 }}
            stroke={axisColor}
            tickFormatter={(v: number) =>
              "$" + Math.round(v).toLocaleString("en-US")
            }
            width={64}
          />
          <ChartTooltip
            formatter={(v) => formatMoney(Number(v))}
            cursor={{ stroke: axisColor }}
            contentStyle={{
              backgroundColor: "hsl(var(--popover))",
              borderColor: "hsl(var(--border))",
              borderRadius: 8,
              fontSize: 13,
            }}
            labelStyle={{
              color: "hsl(var(--popover-foreground))",
              fontWeight: 600,
            }}
          />
          <Legend wrapperStyle={{ fontSize: 13 }} />
          <Bar
            dataKey="revenue"
            name="Revenue"
            fill={revenueColor}
            radius={[3, 3, 0, 0]}
            minPointSize={barHeight}
            isAnimationActive={false}
          />
          <Bar
            dataKey="spend"
            name="Spend"
            fill={spendColor}
            radius={[3, 3, 0, 0]}
            minPointSize={barHeight}
            isAnimationActive={false}
          />
          {/* A card-colored edge keeps the profit line readable where it crosses the bars. */}
          <Line
            dataKey="profit"
            stroke={cardColor}
            strokeWidth={6}
            dot={false}
            activeDot={false}
            legendType="none"
            tooltipType="none"
            isAnimationActive={false}
          />
          <Line
            dataKey="profit"
            name="Profit"
            stroke={profitColor}
            strokeWidth={2}
            dot={false}
            isAnimationActive={false}
          />
        </ComposedChart>
      </ResponsiveContainer>
      <figcaption className="sr-only">
        {data
          .map(
            (p) =>
              p.bucketStart +
              ": revenue " +
              formatMoney(p.revenue) +
              ", spend " +
              formatMoney(p.spend) +
              ", profit " +
              formatMoney(p.profit),
          )
          .join("; ")}
      </figcaption>
    </figure>
  );
}
