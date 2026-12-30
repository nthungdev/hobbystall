import { ERROR_CODES, ERROR_STATUS } from "@hobbystall/shared";
import { describe, expect, it } from "vitest";
import { decryptString, encryptString, sha256Hex } from "../../src/lib/crypto";
import { csvField, csvRow } from "../../src/lib/csv";
import { addDays, daySpan, monthBounds, todayIn } from "../../src/lib/dates";
import { AppError } from "../../src/lib/errors";
import { likePattern } from "../../src/lib/http";
import { RateLimiter } from "../../src/lib/rate-limit";
import { Singleflight } from "../../src/lib/singleflight";
import { isAllowedOrigin } from "../../src/middleware/csrf";
import { lineTotal, roundCents } from "../../src/services/transactions";

const KEY = Buffer.alloc(32, 1).toString("base64");

describe("csv", () => {
  it("escapes formula prefixes on text only and quotes RFC 4180 specials", () => {
    expect(
      csvRow([
        "=SUM(A1)",
        "+1",
        "-x",
        "@me",
        "plain",
        -5,
        2.5,
        null,
        undefined,
      ]),
    ).toBe("'=SUM(A1),'+1,'-x,'@me,plain,-5,2.5,,\r\n");
    expect(csvField("a,b")).toBe('"a,b"');
    expect(csvField('say "hi"')).toBe('"say ""hi"""');
    expect(csvField("two\nlines")).toBe('"two\nlines"');
    expect(csvField('=a,"b"')).toBe(`"'=a,""b"""`);
    expect(csvField(Number.NaN)).toBe("");
  });
});

describe("crypto", () => {
  it("round-trips AES-256-GCM with a random IV and detects tampering", () => {
    const a = encryptString("secret", KEY);
    const b = encryptString("secret", KEY);
    expect(a.iv).not.toBe(b.iv);
    expect(a.ciphertext).not.toContain("secret");
    expect(decryptString(a, KEY)).toBe("secret");
    expect(() => decryptString({ ...a, tag: b.tag }, KEY)).toThrow();
    expect(() =>
      decryptString(a, Buffer.alloc(32, 2).toString("base64")),
    ).toThrow();
    expect(() =>
      encryptString("x", Buffer.alloc(16).toString("base64")),
    ).toThrow("32 bytes");
  });

  it("hashes sha256 hex", () => {
    expect(sha256Hex("abc")).toBe(
      "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
    );
  });

  it("rejects an IV that is not 12 bytes or a tag that is not 16 bytes", () => {
    const enc = encryptString("secret", KEY);
    expect(() =>
      decryptString({ ...enc, iv: Buffer.alloc(8).toString("base64") }, KEY),
    ).toThrow("12 bytes");
    expect(() =>
      decryptString({ ...enc, tag: Buffer.alloc(12).toString("base64") }, KEY),
    ).toThrow("16 bytes");
  });
});

describe("dates", () => {
  it("formats today in a time zone", () => {
    const instant = new Date("2026-11-08T03:00:00Z");
    expect(todayIn("UTC", instant)).toBe("2026-11-08");
    expect(todayIn("America/Los_Angeles", instant)).toBe("2026-11-07");
  });

  it("does day arithmetic", () => {
    expect(addDays("2026-03-01", -1)).toBe("2026-02-28");
    expect(daySpan("2026-11-01", "2026-11-30")).toBe(30);
    expect(monthBounds("2024-02-10")).toEqual({
      from: "2024-02-01",
      to: "2024-02-29",
    });
  });
});

describe("money", () => {
  it("rounds half-up to cents without float drift", () => {
    expect(roundCents(1.005)).toBe(1.01);
    expect(roundCents(2.675)).toBe(2.68);
    expect(roundCents(1e-7)).toBe(0);
    expect(lineTotal(3, 1.005)).toBe(3.03);
    expect(lineTotal(3, 0.1)).toBe(0.3);
  });
});

describe("errors", () => {
  it("maps every code to its documented status", () => {
    for (const code of ERROR_CODES)
      expect(new AppError(code, "x").status).toBe(ERROR_STATUS[code]);
  });
});

describe("likePattern", () => {
  it("escapes wildcards", () => {
    expect(likePattern("50%_off\\")).toBe("%50\\%\\_off\\\\%");
  });
});

describe("RateLimiter", () => {
  it("allows `limit` hits per window per key", () => {
    let now = 0;
    const limiter = new RateLimiter({
      limit: 2,
      windowMs: 1000,
      now: () => now,
    });
    expect([
      limiter.consume("a"),
      limiter.consume("a"),
      limiter.consume("a"),
      limiter.consume("b"),
    ]).toEqual([true, true, false, true]);
    now = 1000;
    expect(limiter.consume("a")).toBe(true);
    now = 5000;
    limiter.prune();
    expect(limiter.consume("a")).toBe(true);
  });
});

describe("Singleflight", () => {
  it("shares one in-flight promise per key and forgets it when settled", async () => {
    const flight = new Singleflight<number>();
    let calls = 0;
    const work = async (): Promise<number> => {
      calls++;
      await new Promise((r) => setTimeout(r, 5));
      return calls;
    };
    const results = await Promise.all([
      flight.run("k", work),
      flight.run("k", work),
      flight.run("other", work),
    ]);
    expect(results[0]).toBe(results[1]);
    expect(calls).toBe(2);
    expect(flight.size).toBe(0);
    await expect(
      flight.run("k", () => Promise.reject(new Error("x"))),
    ).rejects.toThrow("x");
    expect(flight.size).toBe(0);
  });
});

describe("csrf isAllowedOrigin", () => {
  const appOrigin = "http://localhost:5173";

  it("strictly matches appOrigin in production", () => {
    expect(isAllowedOrigin("http://localhost:5173", appOrigin, false)).toBe(
      true,
    );
    expect(isAllowedOrigin("http://localhost:5174", appOrigin, false)).toBe(
      false,
    );
    expect(isAllowedOrigin("http://127.0.0.1:5173", appOrigin, false)).toBe(
      false,
    );
    expect(isAllowedOrigin("https://evil.com", appOrigin, false)).toBe(false);
  });

  it("allows localhost and loopback variations in development", () => {
    expect(isAllowedOrigin("http://localhost:5173", appOrigin, true)).toBe(
      true,
    );
    expect(isAllowedOrigin("http://localhost:5174", appOrigin, true)).toBe(
      true,
    );
    expect(isAllowedOrigin("http://127.0.0.1:5173", appOrigin, true)).toBe(
      true,
    );
    expect(isAllowedOrigin("http://[::1]:5173", appOrigin, true)).toBe(true);
    expect(isAllowedOrigin("https://evil.com", appOrigin, true)).toBe(false);
    expect(isAllowedOrigin("not-a-url", appOrigin, true)).toBe(false);
  });
});
