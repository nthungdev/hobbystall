import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it } from "vitest";
import {
  SegmentedControl,
  type SegmentOption,
} from "@/components/ui/segmented-control";

const OPTIONS: readonly SegmentOption<"all" | "buy" | "sell">[] = [
  { value: "all", label: "All" },
  { value: "buy", label: "Buys", tone: "buy" },
  { value: "sell", label: "Sells", tone: "sell" },
];

function Harness({ initial = "all" as "all" | "buy" | "sell" }) {
  const [value, setValue] = useState(initial);
  return (
    <SegmentedControl
      label="Filter"
      value={value}
      onValueChange={setValue}
      options={OPTIONS}
    />
  );
}

describe("SegmentedControl", () => {
  it("selects options by click and exposes radio semantics", async () => {
    const user = userEvent.setup();
    render(<Harness />);
    expect(screen.getByRole("radiogroup", { name: "Filter" })).toBeTruthy();
    const all = screen.getByRole("radio", { name: "All" });
    const buys = screen.getByRole("radio", { name: "Buys" });
    expect(all).toHaveAttribute("aria-checked", "true");
    expect(buys).toHaveAttribute("aria-checked", "false");

    await user.click(buys);
    expect(buys).toHaveAttribute("aria-checked", "true");
    expect(all).toHaveAttribute("aria-checked", "false");
  });

  it("navigates with arrow keys, Home, and End with wrap-around", async () => {
    const user = userEvent.setup();
    render(<Harness />);
    const all = screen.getByRole("radio", { name: "All" });
    const buys = screen.getByRole("radio", { name: "Buys" });
    const sells = screen.getByRole("radio", { name: "Sells" });

    all.focus();
    await user.keyboard("{ArrowRight}");
    expect(buys).toHaveAttribute("aria-checked", "true");
    expect(buys).toHaveFocus();

    await user.keyboard("{End}");
    expect(sells).toHaveAttribute("aria-checked", "true");
    expect(sells).toHaveFocus();

    await user.keyboard("{ArrowRight}");
    expect(all).toHaveAttribute("aria-checked", "true");
    expect(all).toHaveFocus();

    await user.keyboard("{ArrowLeft}");
    expect(sells).toHaveAttribute("aria-checked", "true");
    expect(sells).toHaveFocus();

    await user.keyboard("{Home}");
    expect(all).toHaveAttribute("aria-checked", "true");
    expect(all).toHaveFocus();
  });
});
