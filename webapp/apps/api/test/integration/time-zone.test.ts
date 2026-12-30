import {
  createTransactionResponseSchema,
  dashboardSummaryResponseSchema,
  dashboardTimeseriesResponseSchema,
} from "@hobbystall/shared";
import { afterEach, describe, expect, it } from "vitest";
import { createTestApp, dataOf, type TestApp } from "../helpers";

let t: TestApp | undefined;
afterEach(async () => {
  await t?.close();
  t = undefined;
});

async function appAt(timeZone: string, now: string): Promise<TestApp> {
  t = await createTestApp({
    env: { APP_TIMEZONE: timeZone },
    now: () => new Date(now),
  });
  return t;
}

describe("today in APP_TIMEZONE", () => {
  it.each([
    [
      "Asia/Ho_Chi_Minh",
      "2026-12-31T16:59:59Z",
      "2026-12-31",
      "2026-12-01",
      "2026-12-31",
    ],
    [
      "Asia/Ho_Chi_Minh",
      "2026-12-31T17:00:00Z",
      "2027-01-01",
      "2027-01-01",
      "2027-01-31",
    ],
    [
      "America/New_York",
      "2026-11-01T03:59:59Z",
      "2026-10-31",
      "2026-10-01",
      "2026-10-31",
    ],
    // Clocks go back on this day, so it lasts 25 hours.
    [
      "America/New_York",
      "2026-11-02T04:59:59Z",
      "2026-11-01",
      "2026-11-01",
      "2026-11-30",
    ],
    [
      "America/New_York",
      "2026-11-02T05:00:00Z",
      "2026-11-02",
      "2026-11-01",
      "2026-11-30",
    ],
    [
      "Pacific/Kiritimati",
      "2024-02-28T10:00:00Z",
      "2024-02-29",
      "2024-02-01",
      "2024-02-29",
    ],
    ["UTC", "2026-12-31T23:59:59Z", "2026-12-31", "2026-12-01", "2026-12-31"],
  ])(
    "%s at %s is %s for a blank date, the export name and the period",
    async (timeZone, now, day, from, to) => {
      const app = await appAt(timeZone, now);
      const editor = await app.loginAs("editor");
      const res = await app.request("POST", "/api/transactions", {
        as: editor,
        body: {
          type: "BUY",
          product: { name: "Fox" },
          quantity: 1,
          unitPrice: 5,
        },
      });
      const saved = await dataOf(res, createTransactionResponseSchema);
      expect(saved.transaction.occurredOn).toBe(day);

      const csv = await app.request("GET", "/api/exports/transactions.csv", {
        as: editor,
      });
      expect(csv.headers.get("content-disposition")).toContain(
        `hobbystall-transactions-${day}.csv`,
      );

      const summary = await dataOf(
        await app.request("GET", "/api/dashboard/summary", { as: editor }),
        dashboardSummaryResponseSchema,
      );
      // Without dates the period is the whole month of "today".
      expect([summary.from, summary.to]).toEqual([from, to]);
      expect(summary.spend).toBe(5);
    },
  );
});

describe("dashboard buckets", () => {
  it("starts weeks on Monday across a year end and keeps every amount", async () => {
    const app = await appAt("UTC", "2026-01-15T12:00:00Z");
    const editor = await app.loginAs("editor");
    for (const [date, unitPrice] of [
      ["2025-12-28", 1],
      ["2025-12-29", 2],
      ["2025-12-31", 4],
      ["2026-01-01", 8],
      ["2026-01-04", 16],
      ["2026-01-05", 32],
    ])
      await app.request("POST", "/api/transactions", {
        as: editor,
        body: {
          type: "BUY",
          date,
          product: { name: "Fox" },
          quantity: 1,
          unitPrice,
        },
      });
    const series = async (query: string) =>
      (
        await dataOf(
          await app.request(
            "GET",
            `/api/dashboard/timeseries?from=2025-12-28&to=2026-01-05&${query}`,
            { as: editor },
          ),
          dashboardTimeseriesResponseSchema,
        )
      ).map((p) => [p.bucketStart, p.spend]);
    expect(await series("bucket=week")).toEqual([
      ["2025-12-22", 1],
      ["2025-12-29", 30],
      ["2026-01-05", 32],
    ]);
    expect(await series("bucket=month")).toEqual([
      ["2025-12-01", 7],
      ["2026-01-01", 56],
    ]);
  });
});
