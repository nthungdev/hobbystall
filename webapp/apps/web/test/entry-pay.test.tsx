import type { EntryPayment, EntryPaySummary } from "@hobbystall/shared";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HttpResponse, http } from "msw";
import { describe, expect, it } from "vitest";
import EntryPayPage from "@/features/entry-pay/entry-pay-page";
import { renderApp } from "./render";
import { db, server } from "./setup";

const ok = (data: unknown, status = 200) =>
  HttpResponse.json({ data }, { status });

function setupEntryPayServer(currency: "VND" | "USD") {
  const summary: EntryPaySummary = {
    userId: db.users[0]!.id,
    displayName: "Payment tester",
    email: "pay@example.com",
    entryCount: 0,
    rate: 0,
    currency,
    owed: 0,
    paid: 0,
    remaining: 0,
  };
  const payments: EntryPayment[] = [];
  const saved: { paidOn: string; amount: number }[] = [];
  server.use(
    http.get("*/api/entry-pay", () => ok([summary])),
    http.get("*/api/entry-pay/users/:id/payments", () => ok(payments)),
    http.post("*/api/entry-pay/users/:id/payments", async ({ request }) => {
      const body = (await request.json()) as {
        paidOn: string;
        amount: number;
      };
      saved.push(body);
      const payment: EntryPayment = {
        ...body,
        id: "00000000-0000-4000-8000-000000000001",
        userId: summary.userId,
        currency,
        createdAt: "2026-11-10T00:00:00.000Z",
      };
      payments.push(payment);
      return ok(payment, 201);
    }),
    http.patch("*/api/entry-pay/payments/:id", async ({ request }) => {
      const body = (await request.json()) as {
        paidOn: string;
        amount: number;
      };
      saved.push(body);
      Object.assign(payments[0]!, body);
      return ok(payments[0]!);
    }),
  );
  return { saved };
}

function paymentCases(currency: "VND" | "USD") {
  const invalid =
    currency === "VND" ? ["0", "-1", "1.5"] : ["0", "-1", "1.001"];
  return [
    {
      correcting: false,
      button: "Record payment",
      invalid,
      valid: currency === "VND" ? 1500 : 1.01,
      beforeCount: 0,
      afterCount: 1,
    },
    {
      correcting: true,
      button: "Save correction",
      invalid,
      valid: currency === "VND" ? 2000 : 2.34,
      beforeCount: 1,
      afterCount: 2,
    },
  ];
}

describe("Entry pay amount validation", () => {
  it.each(["VND", "USD"] as const)(
    "records and corrects valid %s payments while rejecting invalid amounts",
    async (currency) => {
      const user = userEvent.setup();
      const { saved } = setupEntryPayServer(currency);
      renderApp(<EntryPayPage />);
      await user.click(
        await screen.findByRole("button", { name: "Manage pay" }),
      );
      const amount = screen.getByRole("spinbutton", {
        name: `Amount (${currency})`,
      }) as HTMLInputElement;
      const date = screen.getByLabelText(/Payment date/);
      await user.clear(date);
      await user.type(date, "2026-11-10");

      for (const step of paymentCases(currency)) {
        if (step.correcting) {
          await user.click(
            await screen.findByRole("button", { name: "Correct" }),
          );
        }
        const submit = screen.getByRole("button", { name: step.button });
        for (const invalid of step.invalid) {
          await user.clear(amount);
          await user.type(amount, invalid);
          expect(amount.checkValidity()).toBe(false);
          await user.click(submit);
          expect(saved).toHaveLength(step.beforeCount);
        }
        await user.clear(amount);
        await user.type(amount, String(step.valid));
        expect(amount.checkValidity()).toBe(true);
        await user.click(submit);
        await waitFor(() => expect(saved).toHaveLength(step.afterCount));
        expect(saved.at(-1)).toEqual({
          paidOn: "2026-11-10",
          amount: step.valid,
        });
        await waitFor(() => expect(amount).toHaveValue(null));
      }
    },
  );
});
