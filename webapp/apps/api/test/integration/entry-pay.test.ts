import {
  createTransactionResponseSchema,
  entryPaymentListSchema,
  entryPaymentSchema,
  entryPaySummaryListSchema,
  entryPaySummarySchema,
} from "@hobbystall/shared";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  createTestApp,
  dataOf,
  errorOf,
  type Session,
  type TestApp,
} from "../helpers";

let t: TestApp;
let admin: Session;
let editor: Session;
beforeAll(async () => {
  t = await createTestApp();
});
beforeEach(async () => {
  await t.reset();
  admin = await t.loginAs("admin");
  editor = await t.loginAs("editor");
});
afterAll(async () => {
  await t.close();
});

const call = (method: string, path: string, body?: unknown, as?: Session) =>
  t.request(method, path, { body, as: as ?? admin });

describe("entry pay", () => {
  it.each(["VND", "USD"] as const)(
    "persists valid %s amounts and rejects invalid creates and corrections",
    async (currency) => {
      const userPath = "/api/entry-pay/users/" + editor.user.id;
      expect(
        (await call("PATCH", userPath + "/rate", { rate: 1, currency })).status,
      ).toBe(200);
      const amount = currency === "VND" ? 1500 : 1.01;
      const correctedAmount = currency === "VND" ? 2000 : 2.34;
      const payment = await dataOf(
        await call("POST", userPath + "/payments", {
          paidOn: "2026-11-10",
          amount,
        }),
        entryPaymentSchema,
      );
      expect(payment).toMatchObject({ amount, currency });

      for (const invalid of currency === "VND"
        ? [0, -1, 1.5, 1.001, 1_000_000_000_000]
        : [0, -1, 1.001, 1_000_000_000_000]) {
        for (const [method, path] of [
          ["POST", userPath + "/payments"],
          ["PATCH", "/api/entry-pay/payments/" + payment.id],
        ] as const) {
          const response = await call(method, path, {
            paidOn: "2026-11-11",
            amount: invalid,
          });
          expect(response.status).toBe(400);
          expect(await errorOf(response)).toMatchObject({
            error: {
              code: "VALIDATION_ERROR",
              fields: { amount: expect.any(String) },
            },
          });
        }
      }
      expect(
        await dataOf(
          await call("GET", userPath + "/payments"),
          entryPaymentListSchema,
        ),
      ).toEqual([payment]);

      const corrected = await dataOf(
        await call("PATCH", "/api/entry-pay/payments/" + payment.id, {
          paidOn: "2026-11-11",
          amount: correctedAmount,
        }),
        entryPaymentSchema,
      );
      expect(corrected).toMatchObject({
        id: payment.id,
        paidOn: "2026-11-11",
        amount: correctedAmount,
        currency,
      });
      expect(
        await dataOf(
          await call("GET", userPath + "/payments"),
          entryPaymentListSchema,
        ),
      ).toEqual([corrected]);
      const summaries = await dataOf(
        await call("GET", "/api/entry-pay"),
        entryPaySummaryListSchema,
      );
      expect(
        summaries.find((row) => row.userId === editor.user.id),
      ).toMatchObject({ paid: correctedAmount, currency });
    },
  );

  it("counts all active transactions by creator and updates balances from dated payments", async () => {
    const one = await dataOf(
      await call(
        "POST",
        "/api/transactions",
        { type: "BUY", product: { name: "Card" }, quantity: 1, unitPrice: 10 },
        editor,
      ),
      createTransactionResponseSchema,
    );
    await call(
      "POST",
      "/api/transactions",
      { type: "BUY", product: { name: "Other" }, quantity: 1, unitPrice: 10 },
      editor,
    );
    let rows = await dataOf(
      await call("GET", "/api/entry-pay"),
      entryPaySummaryListSchema,
    );
    expect(rows.find((row) => row.userId === editor.user.id)).toMatchObject({
      entryCount: 2,
      rate: 0,
      owed: 0,
      paid: 0,
    });

    const rate = await dataOf(
      await call("PATCH", "/api/entry-pay/users/" + editor.user.id + "/rate", {
        rate: 2000,
        currency: "VND",
      }),
      entryPaySummarySchema,
    );
    expect(rate).toMatchObject({ entryCount: 2, owed: 4000, remaining: 4000 });
    const payment = await dataOf(
      await call(
        "POST",
        "/api/entry-pay/users/" + editor.user.id + "/payments",
        { paidOn: "2026-11-10", amount: 1500 },
      ),
      entryPaymentSchema,
    );
    expect(payment).toMatchObject({
      paidOn: "2026-11-10",
      amount: 1500,
      userId: editor.user.id,
    });
    expect(
      await dataOf(
        await call(
          "GET",
          "/api/entry-pay/users/" + editor.user.id + "/payments",
        ),
        entryPaymentListSchema,
      ),
    ).toHaveLength(1);
    rows = await dataOf(
      await call("GET", "/api/entry-pay"),
      entryPaySummaryListSchema,
    );
    expect(rows.find((row) => row.userId === editor.user.id)).toMatchObject({
      owed: 4000,
      paid: 1500,
      remaining: 2500,
    });

    await dataOf(
      await call("PATCH", "/api/entry-pay/payments/" + payment.id, {
        paidOn: "2026-11-11",
        amount: 1000,
      }),
      entryPaymentSchema,
    );
    await call(
      "POST",
      "/api/transactions/" + one.transaction.id + "/void",
      { reason: "mistake" },
      editor,
    );
    rows = await dataOf(
      await call("GET", "/api/entry-pay"),
      entryPaySummaryListSchema,
    );
    expect(rows.find((row) => row.userId === editor.user.id)).toMatchObject({
      entryCount: 1,
      owed: 2000,
      paid: 1000,
      remaining: 1000,
    });
  });

  it("restricts payment data and edits to admins", async () => {
    expect(
      (await call("GET", "/api/entry-pay", undefined, editor)).status,
    ).toBe(403);
    expect(
      (
        await call(
          "PATCH",
          "/api/entry-pay/users/" + editor.user.id + "/rate",
          { rate: 1000 },
          editor,
        )
      ).status,
    ).toBe(403);
  });
});
