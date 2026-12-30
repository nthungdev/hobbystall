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

/** Revenue, spend and profit per bucket. Its own module so recharts loads apart from the dashboard. */
export default function ProfitChart({
  data,
  bucket,
}: {
  data: TimeseriesPoint[];
  bucket: "week" | "month";
}) {
  const [revenueColor, spendColor, profitColor, gridColor, textColor] =
    useTokenColors(["buy", "sell", "primary", "border", "muted-foreground"]);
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
            stroke={gridColor}
          />
          <YAxis
            tick={{ fill: textColor, fontSize: 12 }}
            stroke={gridColor}
            tickFormatter={(v: number) =>
              "$" + Math.round(v).toLocaleString("en-US")
            }
            width={64}
          />
          <ChartTooltip
            formatter={(v) => formatMoney(Number(v))}
            contentStyle={{ borderRadius: 8, fontSize: 13 }}
          />
          <Legend wrapperStyle={{ fontSize: 13 }} />
          <Bar
            dataKey="revenue"
            name="Revenue"
            fill={revenueColor}
            radius={[3, 3, 0, 0]}
            isAnimationActive={false}
          />
          <Bar
            dataKey="spend"
            name="Spend"
            fill={spendColor}
            radius={[3, 3, 0, 0]}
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
