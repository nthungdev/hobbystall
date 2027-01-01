import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import IntegrationsPage from "@/features/settings/integrations-page";
import { renderApp } from "./render";
import { db } from "./setup";

const reload = vi.fn();
beforeEach(() => {
  reload.mockClear();
  const { origin, href } = window.location;
  vi.stubGlobal("location", { origin, href, reload });
});
afterEach(() => vi.unstubAllGlobals());

const box = () =>
  screen.findByRole("checkbox", { name: /Show TCGplayer thumbnails/ });

describe("the TCGplayer thumbnails setting", () => {
  it("is off by default and says what turning it on means", async () => {
    renderApp(<IntegrationsPage />);
    const checkbox = await box();
    await waitFor(() => expect(checkbox).toBeEnabled());
    expect(checkbox).not.toBeChecked();
    expect(checkbox).toHaveAccessibleDescription(
      /browser then contacts TCGplayer.*TCGplayer's terms require written permission.*person who turns this on is responsible/s,
    );
  });

  it("saves and reloads the page when turned on", async () => {
    const user = userEvent.setup();
    renderApp(<IntegrationsPage />);
    const checkbox = await box();
    await waitFor(() => expect(checkbox).toBeEnabled());
    await user.click(checkbox);
    await waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
    expect(db.tcgplayerThumbnails).toBe(true);
  });

  it("stops at once when turned off", async () => {
    db.tcgplayerThumbnails = true;
    const user = userEvent.setup();
    renderApp(<IntegrationsPage />);
    const checkbox = await box();
    await waitFor(() => expect(checkbox).toBeChecked());
    await user.click(checkbox);
    expect(await screen.findByText("Thumbnails are off.")).toBeTruthy();
    expect(checkbox).not.toBeChecked();
    expect(db.tcgplayerThumbnails).toBe(false);
    expect(reload).not.toHaveBeenCalled();
  });
});
