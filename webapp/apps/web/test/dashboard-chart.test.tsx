import { screen } from "@testing-library/react";
import { HttpResponse, http } from "msw";
import { describe, expect, it, vi } from "vitest";
import DashboardPage from "@/features/dashboard/dashboard-page";
import { renderApp } from "./render";
import { server } from "./setup";

const chart = vi.hoisted(() => {
  let release = () => {};
  const ready = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { ready, release: () => release() };
});
vi.mock("recharts", async () => {
  await chart.ready;
  return vi.importActual("recharts");
});

describe("Dashboard", () => {
  it("shows figures and lists before the chart code arrives", async () => {
    server.use(
      http.get("*/api/dashboard/timeseries", () =>
        HttpResponse.json({
          data: [
            { bucketStart: "2026-12-07", revenue: 15, spend: 20, profit: 5 },
          ],
        }),
      ),
    );
    renderApp(<DashboardPage />);
    expect(await screen.findByText(/ sells · /)).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: "Low stock" }),
    ).toBeInTheDocument();
    expect(screen.queryByRole("figure")).not.toBeInTheDocument();
    chart.release();
    expect(
      await screen.findByRole("figure", {
        name: "Revenue, spend and profit by week",
      }),
    ).toHaveTextContent(
      "2026-12-07: revenue $15.00, spend $20.00, profit $5.00",
    );
  });

  it("keeps the figures when the chart code cannot be downloaded", async () => {
    vi.resetModules();
    vi.doMock("@/features/dashboard/profit-chart", () => {
      throw new Error("offline");
    });
    const { default: Page } = await import(
      "@/features/dashboard/dashboard-page"
    );
    const { renderApp: renderFresh } = await import("./render");
    server.use(
      http.get("*/api/dashboard/timeseries", () =>
        HttpResponse.json({
          data: [
            { bucketStart: "2026-12-07", revenue: 15, spend: 20, profit: 5 },
          ],
        }),
      ),
    );
    renderFresh(<Page />);
    expect(
      await screen.findByText("Couldn't load the chart."),
    ).toBeInTheDocument();
    expect(await screen.findByText(/ sells · /)).toBeInTheDocument();
  });
});
