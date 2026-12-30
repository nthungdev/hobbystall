import { screen, waitFor } from "@testing-library/react";
import { HttpResponse, http } from "msw";
import { expect, it } from "vitest";
import DashboardPage from "@/features/dashboard/dashboard-page";
import { renderApp } from "./render";
import { server } from "./setup";

const answer = (status: number, error: Record<string, unknown>) =>
  server.use(
    http.get("*/api/dashboard/:panel", () =>
      HttpResponse.json({ error, requestId: "r1" }, { status }),
    ),
  );

it.each([
  ["From", "from", "From must be on or before To."],
  ["To", "to", "To must be a date (YYYY-MM-DD)."],
])(
  "shows why the API refused the dates at %s",
  async (label, field, message) => {
    answer(400, {
      code: "VALIDATION_ERROR",
      message,
      fields: { [field]: message },
    });
    renderApp(<DashboardPage />, {
      route: "/?period=custom&from=2026-03-01&to=2026-02-01",
    });
    expect(await screen.findByText(message)).toBeInTheDocument();
    const input = screen.getByLabelText(label);
    expect(input).toBeInvalid();
    expect(input).toHaveAccessibleDescription(message);
    // Four figures and the chart; trying again cannot help.
    await waitFor(() =>
      expect(
        screen.getAllByText("Change the dates to see this panel."),
      ).toHaveLength(5),
    );
    expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
  },
);

it("still offers a retry when a panel fails for another reason", async () => {
  answer(500, { code: "INTERNAL", message: "Something went wrong." });
  renderApp(<DashboardPage />);
  await waitFor(() =>
    expect(screen.getAllByText("Couldn't load this panel.")).toHaveLength(5),
  );
  expect(screen.getAllByRole("button", { name: "Retry" })).toHaveLength(5);
});
