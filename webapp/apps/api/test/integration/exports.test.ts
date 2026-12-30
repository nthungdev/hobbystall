import { CONVERSIONS_HEADERS, INVENTORY_HEADERS } from "@hobbystall/shared";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createTestApp, type Session, type TestApp } from "../helpers";

let t: TestApp;
let editor: Session;
beforeAll(async () => {
  t = await createTestApp();
});
beforeEach(async () => {
  await t.reset();
  editor = await t.loginAs("editor");
  await post("/api/transactions", {
    type: "BUY",
    date: "2026-11-07",
    product: { name: '=HYPERLINK("x")', category: 'Set, "A"' },
    quantity: 2,
    unitPrice: 10,
    counterpartyName: "+Shop",
    note: "line1\nline2",
  });
  await post("/api/transactions", {
    type: "SELL",
    date: "2026-11-08",
    product: { name: "Pack", variant: "Poké Ball" },
    quantity: 1,
    unitPrice: 5,
    counterpartyName: "@bob",
  });
  await post("/api/conversions", {
    date: "2026-11-08",
    fromProduct: { name: "Box" },
    fromQty: 1,
    note: "-note",
    targets: [
      {
        product: { name: "Pack", variant: "Poké Ball" },
        toQty: 4,
        costTransferred: 10,
      },
    ],
  });
});
afterAll(async () => {
  await t.close();
});

async function post(path: string, body: unknown): Promise<void> {
  const res = await t.request("POST", path, { as: editor, body });
  expect(res.status).toBe(201);
}

async function csv(path: string): Promise<{ res: Response; lines: string[] }> {
  const res = await t.request("GET", path, { as: editor });
  const bytes = new Uint8Array(await res.arrayBuffer());
  // Response.text() would silently drop the BOM, so check the raw bytes.
  expect([...bytes.slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
  const text = new TextDecoder("utf-8", { ignoreBOM: true })
    .decode(bytes)
    .slice(1);
  return { res, lines: text.split("\r\n").filter(Boolean) };
}

describe("CSV exports", () => {
  it("escapes formulas and RFC 4180 specials, with sheet headers per type", async () => {
    const { res, lines } = await csv("/api/exports/transactions.csv?type=buy");
    expect(res.headers.get("content-type")).toBe("text/csv; charset=utf-8");
    expect(res.headers.get("content-disposition")).toMatch(
      /^attachment; filename="hobbystall-transactions-\d{4}-\d{2}-\d{2}\.csv"$/,
    );
    expect(lines[0]).toBe(
      "Date,Where,Product name,Category,Qty,Price/Item,Market Price,Total,Note,Original Product Name",
    );
    expect(lines.slice(1).join("\r\n")).toBe(
      `2026-11-07,'+Shop,"'=HYPERLINK(""x"")","Set, ""A""",2,10,,20,"line1\nline2",`,
    );
  });

  it("exports the combined ledger with a Type column", async () => {
    const { lines } = await csv("/api/exports/transactions.csv");
    expect(lines[0]).toBe(
      "Date,Type,Where / Customer,Product Name,Category,Qty,Price,Market Price,Total,Note,Voided,Original Product Name",
    );
    expect(lines[1]).toBe(
      "2026-11-08,SELL,'@bob,Pack (Poké Ball),,1,5,,5,,, ".trimEnd(),
    );
  });

  it("exports conversions one row per line", async () => {
    const { lines } = await csv("/api/exports/conversions.csv");
    expect(lines[0]).toBe(CONVERSIONS_HEADERS.join(","));
    expect(lines[1]).toBe("2026-11-08,Box,1,Pack (Poké Ball),4,10,2.5,'-note");
  });

  it("exports inventory with numbers left unescaped (negative stock stays numeric)", async () => {
    const { lines } = await csv("/api/exports/inventory.csv?sort=name:asc");
    expect(lines[0]).toBe(INVENTORY_HEADERS.join(","));
    expect(lines).toContain("Box,N/A,-1,0,0,0,0,0,0");
    expect(lines.find((l) => l.startsWith("\"'=HYPERLINK"))).toBe(
      `"'=HYPERLINK(""x"")","Set, ""A""",2,10,20,0,0,0,0`,
    );
  });

  it("rejects unknown kinds", async () => {
    expect(
      (await t.request("GET", "/api/exports/users.csv", { as: editor })).status,
    ).toBe(400);
  });
});
