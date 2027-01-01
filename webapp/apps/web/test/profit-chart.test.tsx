import type { TimeseriesPoint } from "@hobbystall/shared";
import { render } from "@testing-library/react";
import { cloneElement, type ReactElement } from "react";
import { describe, expect, it, vi } from "vitest";
import ProfitChart from "@/features/dashboard/profit-chart";

// jsdom has no layout, so the chart gets a fixed size.
vi.mock("recharts", async () => ({
  ...(await vi.importActual<typeof import("recharts")>("recharts")),
  ResponsiveContainer: ({ children }: { children: ReactElement }) =>
    cloneElement(children, { width: 800, height: 300 } as object),
}));

const point = (
  bucketStart: string,
  revenue: number,
  spend: number,
): TimeseriesPoint => ({ bucketStart, revenue, spend, profit: 0 });

/** Where each date sits on the x-axis, and the outer edges of the bars drawn for it. */
function layout(data: TimeseriesPoint[]) {
  const { container } = render(<ProfitChart data={data} bucket="week" />);
  const dates = [
    ...container.querySelectorAll(".recharts-xAxis-tick-labels text"),
  ].map((tick) => Number(tick.getAttribute("x")));
  const bars = [...container.querySelectorAll("path.recharts-rectangle")]
    .map((bar) => {
      const left = Number(bar.getAttribute("x"));
      const width = Number(bar.getAttribute("width"));
      return { left, right: left + width, width };
    })
    .filter((bar) => bar.width > 0);
  const gaps = dates.slice(1).map((x, i) => x - (dates[i] as number));
  const reach = gaps.length ? Math.min(...gaps) / 2 : 800;
  return dates.map((x) => {
    const own = bars.filter((bar) => Math.abs(bar.left - x) < reach);
    return {
      date: x,
      count: own.length,
      widths: own.map((bar) => bar.width),
      middle:
        (Math.min(...own.map((bar) => bar.left)) +
          Math.max(...own.map((bar) => bar.right))) /
        2,
    };
  });
}

describe("Profit chart bars", () => {
  it("centers each date's bars on the date, also when one figure is zero", () => {
    const groups = layout([
      point("2026-11-30", 400, 250),
      point("2026-12-07", 0, 2),
      point("2026-12-14", 600, 0),
      point("2026-12-21", 150, 500),
    ]);
    expect(groups.map((group) => group.count)).toEqual([2, 1, 1, 2]);
    for (const group of groups) expect(group.middle).toBeCloseTo(group.date, 5);
  });

  it("keeps the bars of a single date narrow and centered", () => {
    const [group] = layout([point("2026-12-07", 180, 95)]);
    expect(group?.widths).toEqual([64, 64]);
    expect(group?.middle).toBeCloseTo(group?.date as number, 5);
  });
});
