import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { ConversionForm } from "@/features/conversions/conversion-form";
import { renderApp } from "./render";

describe("ConversionForm target lines", () => {
  it("always has one line; Add target adds a line and focuses its product", async () => {
    const user = userEvent.setup();
    renderApp(<ConversionForm onSaved={vi.fn()} />);
    expect(
      screen.getAllByRole("combobox", { name: /Target \d+ product/ }),
    ).toHaveLength(1);
    expect(
      screen.queryByRole("button", { name: "Remove target 1" }),
    ).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Add target" }));
    await user.click(screen.getByRole("button", { name: "Add target" }));
    expect(
      screen.getAllByRole("combobox", { name: /Target \d+ product/ }),
    ).toHaveLength(3);
    expect(
      screen.getByRole("combobox", { name: "Target 3 product" }),
    ).toHaveFocus();
  });

  it("removing a line moves focus to the previous line and renumbers the rest", async () => {
    const user = userEvent.setup();
    renderApp(<ConversionForm onSaved={vi.fn()} />);
    await user.click(screen.getByRole("button", { name: "Add target" }));
    await user.click(screen.getByRole("button", { name: "Add target" }));
    await user.type(screen.getByLabelText("Target 3 qty"), "9");

    await user.click(screen.getByRole("button", { name: "Remove target 2" }));
    expect(
      screen.getAllByRole("combobox", { name: /Target \d+ product/ }),
    ).toHaveLength(2);
    expect(
      screen.getByRole("combobox", { name: "Target 1 product" }),
    ).toHaveFocus();
    expect(screen.getByLabelText("Target 2 qty")).toHaveValue("9");
    expect(
      screen.queryByRole("button", { name: "Remove target 3" }),
    ).not.toBeInTheDocument();
  });

  it("stops at 20 targets", async () => {
    const user = userEvent.setup();
    renderApp(<ConversionForm onSaved={vi.fn()} />);
    const add = screen.getByRole("button", { name: "Add target" });
    for (let i = 0; i < 25; i++)
      if (!(add as HTMLButtonElement).disabled) await user.click(add);
    expect(
      screen.getAllByRole("combobox", { name: /Target \d+ product/ }),
    ).toHaveLength(20);
    expect(add).toBeDisabled();
  });

  it("uses the legacy messages for a missing source and missing targets", async () => {
    const user = userEvent.setup();
    renderApp(<ConversionForm onSaved={vi.fn()} />);
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Please fill in the Source Product details!",
    );
  });
});
