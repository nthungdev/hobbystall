import { MARKET_LIMIT_MESSAGES } from "@hobbystall/shared";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HttpResponse, http } from "msw";
import { describe, expect, it } from "vitest";
import MarketColorsPage from "@/features/settings/market-colors-page";
import SettingsLayout from "@/features/settings/settings-layout";
import { MARKET_LIMITS_QUERY_KEY } from "@/hooks/use-market-limits";
import { renderApp } from "./render";
import { db, server } from "./setup";

const open = async () => {
  const { queryClient } = renderApp(<MarketColorsPage />, {
    route: "/settings/market-colors",
  });
  const buys = await screen.findByRole("form", { name: "Buys" });
  const sells = screen.getByRole("form", { name: "Sells" });
  return { buys, sells, queryClient, user: userEvent.setup() };
};
const inputs = (form: HTMLElement) =>
  within(form).getAllByRole<HTMLInputElement>("textbox");
const values = (form: HTMLElement) => inputs(form).map((i) => i.value);

describe("Market colors settings", () => {
  it("saves one side, then resets it to the default", async () => {
    const { buys, sells, user } = await open();
    expect(values(buys)).toEqual(["20", "40", "60", "80"]);
    const save = within(buys).getByRole("button", { name: "Save" });
    expect(save).toBeDisabled();

    const last = within(buys).getByLabelText("Buys, Light red, below");
    await user.clear(last);
    await user.type(last, "75.5");
    expect(within(buys).getByText("75.5% or more")).toBeVisible();
    await user.click(save);
    expect(await within(buys).findByText("Limits saved.")).toBeVisible();
    expect(db.marketLimits).toEqual({ buy: [20, 40, 60, 75.5], sell: null });
    expect(screen.getByText("Your limits")).toBeVisible();
    expect(values(sells)).toEqual(["20", "40", "60", "80"]);

    await user.click(
      within(buys).getByRole("button", { name: "Reset to default" }),
    );
    await user.click(await screen.findByRole("button", { name: "Reset" }));
    await waitFor(() => expect(db.marketLimits.buy).toBeNull());
    expect(
      await screen.findByText("Back to the default limits."),
    ).toBeVisible();
    expect(values(buys)).toEqual(["20", "40", "60", "80"]);
  });

  it("marks limits that are out of order or not a number, and sends nothing", async () => {
    const { sells, user } = await open();
    const [first, second, third] = inputs(sells);
    await user.clear(second!);
    await user.type(second!, "10{Enter}");
    expect(second).toHaveAccessibleDescription(MARKET_LIMIT_MESSAGES.order(20));
    expect(second).toHaveFocus();
    expect(second).toBeInvalid();
    await user.clear(third!);
    await user.type(third!, "many{Enter}");
    expect(third).toHaveAccessibleDescription(MARKET_LIMIT_MESSAGES.number);
    await user.clear(first!);
    await user.keyboard("{Enter}");
    expect(first).toHaveAccessibleDescription(MARKET_LIMIT_MESSAGES.number);
    expect(db.marketLimits.sell).toBeNull();

    await user.click(within(sells).getByRole("button", { name: "Cancel" }));
    expect(values(sells)).toEqual(["20", "40", "60", "80"]);
    expect(first).toBeValid();
  });

  it("shows what the server rejects and keeps the typed limits", async () => {
    server.use(
      http.put("/api/market-limits/:side", () =>
        HttpResponse.json(
          {
            error: {
              code: "VALIDATION_ERROR",
              message: "Server says no.",
              fields: { "limits.2": "Server says no." },
            },
            requestId: "test",
          },
          { status: 400 },
        ),
      ),
    );
    const { buys, user } = await open();
    const third = inputs(buys)[2]!;
    await user.clear(third);
    await user.type(third, "61{Enter}");
    await waitFor(() =>
      expect(third).toHaveAccessibleDescription("Server says no."),
    );
    expect(third).toHaveValue("61");
  });

  it("keeps the limits locked, and ignores an older read, while it saves", async () => {
    const { buys, queryClient, user } = await open();
    const before = await (await fetch("/api/market-limits")).json();
    const release: (() => void)[] = [];
    const hold = () => new Promise<void>((resolve) => release.push(resolve));
    server.use(
      http.put("/api/market-limits/:side", async () => {
        await hold();
        const { data } = before;
        const buy = { ...data.buy, limits: [25, 40, 60, 80], custom: true };
        return HttpResponse.json({ data: { ...data, buy } });
      }),
      http.get("/api/market-limits", async () => {
        await hold();
        return HttpResponse.json(before);
      }),
    );
    const [first, second] = inputs(buys);
    await user.clear(first!);
    await user.type(first!, "25{Enter}");
    await waitFor(() => expect(release).toHaveLength(1));
    expect(second).toHaveAttribute("readonly");
    // Another page mounts and reads the limits before the save answers.
    void queryClient.refetchQueries({ queryKey: MARKET_LIMITS_QUERY_KEY });
    await waitFor(() => expect(release).toHaveLength(2));
    release[0]!();
    expect(await within(buys).findByText("Limits saved.")).toBeVisible();
    release[1]!();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(first).toHaveValue("25");
    expect(second).not.toHaveAttribute("readonly");
  });

  it("is the only settings page that a viewer sees", async () => {
    db.role = "viewer";
    renderApp(<SettingsLayout />, { route: "/settings/market-colors" });
    const nav = await screen.findByRole("navigation", { name: "Settings" });
    expect(await within(nav).findByRole("link")).toHaveTextContent(
      "Market colors",
    );
  });
});
