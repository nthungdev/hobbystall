import { describe, expect, it } from "vitest";
import { CACHE_TTL_MS, cacheKey } from "../../src/pokewallet/cache";
import { parseUpstreamTimestamp } from "../../src/pokewallet/client";
import { exhaustedQuota } from "../../src/pokewallet/quota";

describe("pokewallet helpers", () => {
  it("namespaces cache keys by sha256 of the URL", () => {
    expect(cacheKey("https://api.pokewallet.io/sets")).toMatch(
      /^pw:v1:[0-9a-f]{64}$/,
    );
    expect(cacheKey("a")).not.toBe(cacheKey("b"));
  });

  it("uses the documented TTLs", () => {
    expect(CACHE_TTL_MS.search).toBe(15 * 60_000);
    expect(CACHE_TTL_MS.card).toBe(15 * 60_000);
    expect(CACHE_TTL_MS.sets).toBe(6 * 3_600_000);
    expect(CACHE_TTL_MS.image).toBe(30 * 86_400_000);
  });

  it("treats a zero quota as exhausted only for an hour", () => {
    const now = new Date("2026-11-08T12:00:00Z");
    const recent = new Date("2026-11-08T11:30:00Z");
    const old = new Date("2026-11-08T10:59:00Z");
    expect(exhaustedQuota({ hour: 0, day: 5, updatedAt: recent }, now)).toBe(
      "hour",
    );
    expect(exhaustedQuota({ hour: 3, day: 0, updatedAt: recent }, now)).toBe(
      "day",
    );
    expect(exhaustedQuota({ hour: 0, day: 5, updatedAt: old }, now)).toBeNull();
    expect(
      exhaustedQuota({ hour: 4, day: 5, updatedAt: recent }, now),
    ).toBeNull();
    expect(
      exhaustedQuota({ hour: null, day: null, updatedAt: null }, now),
    ).toBeNull();
  });

  it("reads zone-less upstream timestamps as UTC", () => {
    expect(
      parseUpstreamTimestamp("2025-12-27T05:14:43.451818")?.toISOString(),
    ).toBe("2025-12-27T05:14:43.451Z");
    expect(
      parseUpstreamTimestamp("2025-12-27T05:14:43+02:00")?.toISOString(),
    ).toBe("2025-12-27T03:14:43.000Z");
    expect(parseUpstreamTimestamp("")).toBeNull();
    expect(parseUpstreamTimestamp("garbage")).toBeNull();
  });
});
