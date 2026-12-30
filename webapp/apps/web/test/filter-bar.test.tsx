import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it } from "vitest";
import {
  DEFAULT_FILTERS,
  FilterBar,
  type PriceFilters,
} from "@/features/prices/filter-bar";

function Harness({ initial }: { initial: PriceFilters }) {
  const [filters, setFilters] = useState(initial);
  const [open, setOpen] = useState(false);
  return (
    <>
      <FilterBar
        filters={filters}
        onChange={setFilters}
        panelOpen={open}
        onPanelOpenChange={setOpen}
        panelId="panel"
      />
      <div id="panel" hidden={!open} />
      <output data-testid="sort">{filters.sort}</output>
    </>
  );
}

const THREE: PriceFilters = {
  ...DEFAULT_FILTERS,
  rarity: "Rare",
  productType: "card",
  minPrice: "5",
};

describe("FilterBar tags", () => {
  it("shows one tag per active filter and names the chip with the count", () => {
    render(<Harness initial={THREE} />);
    const tags = screen.getByRole("list", { name: "Active filters" });
    expect(tags).toHaveTextContent("Rare");
    expect(tags).toHaveTextContent("Cards only");
    expect(tags).toHaveTextContent("Min $5.00");
    expect(
      screen.getByRole("button", { name: "Filters (3 active)" }),
    ).toHaveAttribute("aria-expanded", "false");
  });

  it("removing a tag clears only that filter and focuses the next ×, then the previous, then the Filters chip", async () => {
    const user = userEvent.setup();
    render(<Harness initial={THREE} />);

    await user.click(
      screen.getByRole("button", { name: "Remove Cards only filter" }),
    );
    expect(
      screen.queryByRole("button", { name: "Remove Cards only filter" }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Remove Min $5.00 filter" }),
    ).toHaveFocus();
    expect(
      screen.getByRole("button", { name: "Remove Rare filter" }),
    ).toBeInTheDocument();

    await user.keyboard("{Enter}");
    expect(
      screen.getByRole("button", { name: "Remove Rare filter" }),
    ).toHaveFocus();

    await user.keyboard("{Enter}");
    expect(
      screen.queryByRole("list", { name: "Active filters" }),
    ).not.toBeInTheDocument();
    const chip = screen.getByRole("button", { name: "Filters" });
    expect(chip).toHaveFocus();
  });

  it("the Sort chip changes order without opening the panel and never makes a tag", async () => {
    const user = userEvent.setup();
    render(<Harness initial={DEFAULT_FILTERS} />);
    await user.selectOptions(
      screen.getByRole("combobox", { name: "Sort" }),
      "price-desc",
    );
    expect(screen.getByTestId("sort")).toHaveTextContent("price-desc");
    expect(screen.getByRole("button", { name: "Filters" })).toHaveAttribute(
      "aria-expanded",
      "false",
    );
    expect(
      screen.queryByRole("list", { name: "Active filters" }),
    ).not.toBeInTheDocument();
  });
});
