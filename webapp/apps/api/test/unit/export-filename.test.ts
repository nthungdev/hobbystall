import { expect, it } from "vitest";
import { exportFilename } from "../../src/services/exports";

it.each([
  ["HobbyStall", "hobbystall-inventory-2026-01-02.csv"],
  ["HobbyStall (Staging)", "hobbystall-staging-inventory-2026-01-02.csv"],
  ['Pokémon "Shop"\r\n', "pokemon-shop-inventory-2026-01-02.csv"],
  ["Đà Nẵng Shop", "da-nang-shop-inventory-2026-01-02.csv"],
  ["Smørrebrød Łódź", "smorrebrod-lodz-inventory-2026-01-02.csv"],
  ["Straße Æther Œuvre", "strasse-aether-oeuvre-inventory-2026-01-02.csv"],
  ["Kapıcı Þór ðe", "kapici-thor-de-inventory-2026-01-02.csv"],
  ["カード", "export-inventory-2026-01-02.csv"],
])("names exports after the app %j", (name, expected) => {
  expect(exportFilename(name, "inventory", "2026-01-02")).toBe(expected);
});
