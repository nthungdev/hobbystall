import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SearchBox } from "@/components/ui/search-box";

const type = (text: string) =>
  fireEvent.change(screen.getByRole("searchbox"), { target: { value: text } });
const wait = (ms: number) => act(() => vi.advanceTimersByTime(ms));

describe("SearchBox", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it("reports the trimmed text once typing stops, and not on mount", () => {
    const onSearch = vi.fn();
    render(<SearchBox value="" onSearch={onSearch} />);
    wait(1000);
    type("pi");
    wait(200);
    type("pika ");
    wait(299);
    expect(onSearch).not.toHaveBeenCalled();
    wait(1);
    expect(onSearch.mock.calls).toEqual([["pika"]]);
    expect(screen.getByRole("searchbox")).toHaveValue("pika ");
  });

  it("keeps newer typing when its own earlier search comes back as the value", () => {
    const onSearch = vi.fn();
    const { rerender } = render(<SearchBox value="" onSearch={onSearch} />);
    type("pika");
    wait(300);
    type("pikach");
    rerender(<SearchBox value="pika" onSearch={onSearch} />);
    expect(screen.getByRole("searchbox")).toHaveValue("pikach");
    wait(300);
    expect(onSearch.mock.calls).toEqual([["pika"], ["pikach"]]);
  });

  it("follows a value changed elsewhere without searching again", () => {
    const onSearch = vi.fn();
    const { rerender } = render(<SearchBox value="pika" onSearch={onSearch} />);
    rerender(<SearchBox value="" onSearch={onSearch} />);
    expect(screen.getByRole("searchbox")).toHaveValue("");
    rerender(<SearchBox value="eevee" onSearch={onSearch} />);
    expect(screen.getByRole("searchbox")).toHaveValue("eevee");
    wait(1000);
    expect(onSearch).not.toHaveBeenCalled();
  });
});
