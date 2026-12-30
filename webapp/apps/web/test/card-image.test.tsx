import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { CardImage } from "@/components/card-image";

describe("CardImage", () => {
  it.each([
    { width: 192, compact: false, text: "Image unavailable." },
    { width: 48, compact: false, text: "No image" },
    { width: 24, compact: true, text: "Image unavailable." },
  ])(
    "shows a placeholder that fits when the picture request fails ($width px)",
    ({ width, compact, text }) => {
      render(
        <CardImage cardId="pk-box" alt="Box" width={width} compact={compact} />,
      );
      expect(screen.queryByText(text)).not.toBeInTheDocument();
      fireEvent.error(screen.getByRole("img", { name: "Box" }));
      expect(screen.getByText(text)).toBeInTheDocument();
      expect(screen.queryByRole("img")).not.toBeInTheDocument();
    },
  );
});
