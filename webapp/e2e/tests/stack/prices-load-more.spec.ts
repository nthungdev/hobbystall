import { expect, test } from "./fixtures";

for (const viewport of [
  { width: 1280, height: 720 },
  { width: 390, height: 844 },
]) {
  test(`scrolls to every loaded result after Load more at ${viewport.width}px`, async ({
    page,
  }) => {
    await page.setViewportSize(viewport);
    // The PokeWallet mock has 250 cards for this search: three pages of up to 100.
    await page.goto("/prices?q=testmon");
    const rows = page
      .getByRole("list", { name: "Results" })
      .getByRole("button");
    const more = page.getByRole("button", { name: "Load more" });
    await expect(rows).toHaveCount(100);
    // A real wheel, because scrollIntoView also moves a box that a person cannot scroll.
    // The wheel scroll is animated and keeps going when the page below it grows, so wait for it to end.
    const wheelToEnd = async () => {
      const ended = page.evaluate(
        () =>
          new Promise<void>((resolve) => {
            addEventListener("scrollend", () => resolve(), {
              capture: true,
              once: true,
            });
          }),
      );
      await page.mouse.move(viewport.width / 2 - 20, viewport.height / 2);
      await page.mouse.wheel(0, 100_000);
      await ended;
    };

    for (const [loaded, next] of [
      [100, 200],
      [200, 250],
    ] as const) {
      const lastRow = rows.nth(loaded - 1);
      await wheelToEnd();
      await expect(lastRow).toBeInViewport();
      await expect(more).toBeInViewport({ ratio: 1 });
      const position = await lastRow.boundingBox();
      await more.click();
      await expect(rows).toHaveCount(next);
      // The appended page does not move what was on screen.
      expect(await lastRow.boundingBox()).toEqual(position);
    }
    await wheelToEnd();
    await expect(rows.last()).toBeInViewport();
    await expect(more).toHaveCount(0);
  });
}
