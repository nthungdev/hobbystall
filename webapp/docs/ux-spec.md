# HobbyStall web app: UX spec

Replaces a Google Sheet and its sidebars (Price Checker, Trade Form, Convert Inventory, Update Inventory). "The sheet" and "legacy" below mean that tool. Its code is not in this repo.

Stack: React 18, Vite, TypeScript, Tailwind, Radix/shadcn, TanStack Query/Table, lucide-react, cmdk.

## 0. Global rules

| Rule | Requirement |
| --- | --- |
| Layout stability | CLS = 0. Async regions render fixed-height skeletons. Card images use `aspect-[63/88]`, other images use explicit width and height. The progress line keeps its 2px slot when idle. Status lines keep `min-h-5` when empty. |
| Accessibility | WCAG 2.1 AA. Every control works by keyboard. Use `focus-visible:ring-2 ring-ring ring-offset-2`; never `outline:none` without a ring. Text contrast ≥ 4.5:1, UI borders and icons ≥ 3:1. Live regions (`role="status"`) for search, save and quota messages. |
| Motion | All transitions ≤ 240ms. Under `motion-reduce`, use a ≤ 100ms opacity change only. Don't animate layout properties in tables. |
| Responsive | Mobile-first, 375px to 4K. The page never scrolls sideways. Grids scroll inside their own `overflow-x-auto` container with a sticky first column. Content width is capped at `max-w-screen-2xl`, except grids, which run full width. |
| Money | USD only outside entry pay. Entry pay supports VND and USD per user, defaulting to VND; VND amounts are whole numbers and USD amounts can include cents. Format with `tabular-nums`, right-aligned. Negatives show with a minus sign and use the loss color, so the sign carries the meaning and color is never the only cue. Missing values show `—`. |
| Quantities | Integers > 0. Amounts 0 to 1,000,000,000. Validate on the client and again on the server. |
| PokeWallet quota | 100/hr, 1000/day. Searches run only on Enter or button press, never while typing. Results are cached (search and cards 15 min, sets 6 h, images 30 d). A cache hit does not change the quota display. |
| Roles | `viewer`: read everything, use Price Checker, copy prices, export CSV, set their own market colors. `editor`: also create, edit, void and convert. `admin`: also the other Settings pages (users, API key, import, locations, audit log). Hide controls the role can't use rather than disabling them; for destructive actions, show a tooltip explaining why. |

## 1. Information architecture

```
/login
/                      Dashboard
/prices                Price Checker      ?q=&set=&lang=&product=&rarity=&type=&variant=&min=&max=&sort=&card=
/transactions          Ledger             ?type=buy|sell&from=&to=&where=&q=&voided=1
/transactions/new      New Buy/Sell       ?type=buy|sell&product=&variant=&price=&market=  (drawer over current route)
/conversions           Conversions list
/conversions/new       New conversion (drawer)
/inventory             Inventory          ?group=set|type|none&q=&low=1
/catalog               Catalog
/catalog/:id           Product detail (history, stock, price)
/settings/market-colors Own color limits for "% of market" (every role)
/settings/locations    Suppliers and customers/platforms (admin)
/settings/users        Users and roles (admin)
/settings/integrations PokeWallet key (admin)
/settings/import       CSV import wizard (admin)
```

All filter and sort state lives in the URL, so links can be shared and Back works.

### App shell

| Breakpoint | Nav | Top bar |
| --- | --- | --- |
| `< md` (375–767) | Bottom tab bar (56px): Dashboard, Prices, Transactions, Inventory, More (sheet with Conversions, Catalog, Settings). | 56px: page title, search icon (opens palette), **New** button. |
| `md`–`lg` | Icon rail, 56px, with tooltips. | 56px: palette trigger ("Search or jump… ⌘K"), **New** split button, quota badge, user menu. |
| `≥ lg` | Sidebar, 240px, collapsible to the rail with `[`. The state persists in localStorage, wrapped in try/catch. | Same as `md`. |

Sidebar groups: **Overview** (Dashboard), **Trade** (Transactions, Conversions), **Stock** (Inventory, Catalog), **Market** (Price Checker), with **Settings** pinned at the bottom. The active item uses `aria-current="page"`.

**Footer**, below every page and on the sign-in page: "Data by PokéWallet" (link), "Source code" (link from `SOURCE_URL`) and "Not affiliated with Nintendo, The Pokémon Company or TCGplayer." Page content is at least one screen tall, so the footer does not move while a page loads.

The logo is the first letter of `APP_NAME`.

**New** split button: the primary action is New buy. The menu holds New buy (`N B`), New sell (`N S`) and Convert (`N C`). Viewers don't see it.

### Command palette (⌘K / Ctrl+K)

A cmdk dialog, 640px wide on desktop and full-screen on mobile. Focus is trapped while open, and Esc closes it and returns focus to the trigger.

| Group | Items | Behaviour |
| --- | --- | --- |
| Actions | New buy, New sell, Convert inventory, Check price, Export transactions CSV | Shows the shortcut hint (`Kbd`). Role-gated. |
| Navigate | Every route | Fuzzy match. |
| Catalog | Local catalog matches: name, number, set, in-stock qty | Instant (no quota). Enter opens `/catalog/:id`; ⌘Enter opens New buy prefilled with that product. |
| PokeWallet | "Search PokeWallet for "<q>"" | Shown when q has ≥ 3 characters. Runs only when chosen, and opens `/prices?q=<q>`. With fewer characters it shows "Type at least 3 characters." disabled. |
| Recent | The last 5 opened products or searches | From localStorage. |

### Global shortcuts

Ignored while focus is in a text field, except ⌘K and Esc.

| Keys | Action |
| --- | --- |
| ⌘K / Ctrl+K | Command palette |
| `/` | Focus the page's search input |
| `?` | Shortcut sheet (dialog) |
| `G` then `D` / `P` / `T` / `C` / `I` / `K` / `S` | Dashboard / Prices / Transactions / Conversions / Inventory / Catalog / Settings |
| `N` then `B` / `S` / `C` | New buy / New sell / Convert |
| `[` | Collapse or expand the sidebar |
| ⌘Enter | Save the open form |
| ⌘⇧Enter | Save & add another |
| Esc | Close the top layer (popover → drawer → dialog) |

## 2. Screens

States legend: **E** empty, **L** loading, **X** error.

### 2.1 Login

- A centered card (`max-w-sm`) with the logo, "Sign in to HobbyStall", and a **Continue with Google** button.
- The server starts an OIDC authorization-code flow. Return to the validated safe `next` path after successful sign-in.
- On an empty installation, the first verified Google account becomes admin. After that account is created, admins must invite all other users.
- Show clear errors for canceled sign-in, an email that is not invited, an unverified Google email, and a disabled HobbyStall account.

### 2.2 Dashboard

Layout: a period selector (segmented: 7d · 30d · MTD · QTD · YTD · Custom, default MTD, shown as `?period=` in the URL) over a KPI row, then a two-column area (`lg:grid-cols-3`: activity spans 2, low stock spans 1). Everything stacks on mobile.

| Tile | Value | Sub-line |
| --- | --- | --- |
| Inventory value (cost) | Σ in stock × avg buy cost | `N items · M units` |
| Value at market | Σ in stock × TCGplayer market | `Unrealized +$X` (gain/loss color and sign); "Prices as of <date>" |
| Period P&L | Realized: Σ (sell price − avg buy cost) × sell qty in the period | `Margin 23.4%`, delta vs the previous period |
| Revenue / Spend | Σ sell totals / Σ buy totals in the period | Counts of sells and buys |

- KPI tiles are `min-h-[112px]`. **L**: skeletons sized to the tile, with a number bar and a sub-line bar.
- **Recent activity**: the last 10 transactions and conversions. Each row shows a type badge (Buy/Sell/Convert), the product, qty × price, the total, the relative date and who logged it, and opens its ledger row. **E**: "No activity yet. Log your first buy." with a **New buy** button.
- **Low stock**: items where in stock ≤ threshold (per product; default from Settings, initially 1), sorted by qty ascending. Each row has a **Restock** button that opens New buy prefilled. **E**: "Nothing is running low."
- **X** per panel: "Couldn't load this panel." with a **Retry** button. Other panels keep working.
- Market values are recomputed from cached catalog prices and never trigger a PokeWallet request on load.

### 2.3 Price Checker (`/prices`)

Ports every search, filter, set browse, card detail and error behaviour of the sheet's Price Checker. "Insert into cell" and "Use selected cell" are replaced as described below.

**Layout**

- `≥ lg`: two panes. The left pane (`w-[420px]`, scrolls independently) holds search, chips, tags, the filter panel, the results list and Load more. The right pane holds the card detail of the selected row (`?card=`). **E** right pane: "Select a card to see TCGplayer prices."
- `< lg`: one column. Selecting a row expands it in place (accordion, `aria-expanded`), matching the sidebar.
- Footer strip (both layouts): `Quota left: N/hr · M/day`, or `Quota left: —` before the first request.

**Search**

- Input placeholder "Name, number or set" with `role="search"` and maxlength 200. Search runs on Enter or **Search**, never while typing.
- With 1–2 characters: "Type at least 3 characters." and no request is sent.
- Name, number (`148`, `148/165`) and combined (`Charizard ex 199/165`) queries are supported.
- Language select: Default (EN/JA) sends no `lang`; the other languages are listed.
- **Load more** appends without duplicates and shows "Loading more…" in the button, which keeps its width.
- A 2px indeterminate progress line sits under the search bar. Its slot is always reserved.

**Set browse**

- The Set select (inside Filters) lists sets newest first as "Name (CODE) · lang". Its first option is "All sets (search)".
- Choosing a set lists its cards, up to 200 per page, with Load more. Choosing "All sets (search)" returns to search mode.
- Ambiguous code: "That set code matches several sets. Pick the set from the Set dropdown instead."

**Filters and sort chips**

- **Filters** chip (`aria-expanded`, `aria-controls`): the chevron rotates 180° in 150ms. With filters active, it switches to the primary tone and shows a count badge, and its accessible name becomes "Filters (2 active)".
- Panel fields: Set, Language, Product (All/Card/Sealed), Rarity, Card type, Variant, Min $, Max $, and **Reset filters**. Rarity, Card type and Variant list only values present in the results.
- Min/Max apply to the headline price, inclusive. While a range is set, unpriced cards are hidden.
- **Sort** chip: a native select styled as a chip with options Relevance, Price: high to low, Price: low to high, Number, Name. It has a visible focus ring and never opens the panel.
- Unpriced cards come last in both price sorts. Number sort is natural (`2`, `010`, `010a`, `011`, `062/088`). Name sort is A→Z.
- **Removable tags** go under the chips (`ul aria-label="Active filters"`), for example `Rare`, `Cards only`, `Min $5.00`. Set, language and sort don't produce tags.
- **×** on a tag clears that filter only. Focus then moves to the next tag's ×, else the previous one, else the Filters chip.
- **Reset filters** restores every default, sort included, clears the tags and hides the badge.
- Chips and tags wrap (`flex-wrap gap-2`) and never scroll sideways.

**Result row** (`min-h-14`; the thumbnail is 40×56 and its slot is reserved)

- Shows name, number, set and rarity, a "Sealed" badge when sealed, and a muted "Market" label with `$X` right-aligned. Without a TCGplayer market price, only `—` shows.
- The thumbnail slot is blank until the card is opened, then shows its PokeWallet image. With the TCGplayer thumbnails setting on, a row with a TCGplayer link instead loads the product picture from TCGplayer as it comes near the screen, with a pulsing placeholder and no referrer. If that fails, the row behaves as with the setting off.
- Headline price is the first variant priced in `VARIANT_PRIORITY` order (Normal, Holofoil, Reverse Holofoil, 1st Edition, …).
- Rows are buttons (`aria-expanded` on mobile, `aria-pressed`/selected on desktop). Enter or Space opens one. ↑/↓ move between rows while the list has focus (roving tabindex).

**Card detail**

- Image: `aspect-[63/88] w-48`, skeleton until loaded. Fallback text: "Image unavailable."
- Header: name, number · set · rarity, and "View on TCGplayer ↗" (https only, `target="_blank" rel="noopener noreferrer"`).
- Section heading "TCGplayer prices (USD)" with a **?** button (`aria-label="About these prices"`, `aria-expanded`).
- One `PriceBlock` per printing:
  - Variant name.
  - **`Market $X`** (text-xl, semibold).
  - A muted line `Low $1.00 · Mid — · High $5.00`.
  - A muted line `Direct Low $X`.
  - A muted line "Prices as of Dec 27, 2025" in local time, omitted when `updatedAt` is missing or unparseable.
  - Actions: **Copy** (ghost, icon) and **Use price ▾** (split button: New buy with this price / New sell with this price; hidden for viewers).
- **About these prices** popover (Radix Popover, `role="dialog"`):
  - Market: "TCGplayer's market price for this printing, based on recent completed sales."
  - Low · Mid · High: "The range of current listings on TCGplayer."
  - Direct Low: "The lowest listing from a TCGplayer Direct seller."
  - Note: "Prices come from TCGplayer via PokéWallet (link) and refresh about once a day, so they can lag tcgplayer.com."
  - Note: "TCGplayer's product page shows a Near Mint price that is closer to live, so it won't match exactly."
  - It closes on **?**, **×**, Esc or an outside click. **×** and Esc return focus to **?**.
- No prices: the list shows `—`, and the detail shows "No TCGplayer prices." with no Copy or Use buttons.
- **Copy** writes a plain number (`2.50`) and shows the status "Copied 2.50.". When clipboard access fails, a selected read-only input appears with "Press Ctrl+C (⌘C on Mac) to copy the selected price."
- **Use price** opens `/transactions/new?type=buy|sell` prefilled with Product name (`Name 199/165`, or the name alone for sealed), Set, Variant (mapped, see § 2.5), Market price, and Price/Item set to that price. Price/Item gets focus with its text selected so typing replaces it.

**Seeding (replaces "Use selected cell")**

- Inventory, Transactions and Catalog rows have a **Check price** row action → `/prices?q=<name>`. A trailing ` (Variant)` is stripped, so `Gholdengo ex 252/182 (Holofoil)` searches `Gholdengo ex 252/182`.

**Price Checker states**

| State | Copy |
| --- | --- |
| E (no query yet) | "Search by name, number or set, or pick a set under Filters." |
| E (no results) | "No cards found." / "No products found." (Product = Sealed) |
| E (filters hide all) | "No cards match these filters." + **Reset filters** |
| L | 6 skeleton rows at the row height. Detail pane: image, price, "Loading prices…" |
| X no key | "No PokeWallet API key set. Ask an admin to add it in Settings → Integrations." (admins see a link) |
| X bad key | "PokeWallet rejected the API key. Ask an admin to update it in Settings → Integrations." |
| X quota | "Hourly PokeWallet quota used up. Try again later." / "Daily PokeWallet quota used up. Try again tomorrow." |
| X offline | "Could not reach PokeWallet. Check your connection and try again." |
| X 5xx | "PokeWallet is having trouble. Try again later." |
| X 400 | "PokeWallet rejected the request. Check the search text and filters." |

Error messages never include the key or a stack trace. A failed search clears the old results and Load more.

**Shortcuts**: `/` focuses search, Enter searches, `F` toggles Filters, ↑/↓ moves between results, Enter opens a result, `C` copies the selected card's headline price, `B` / `S` use the headline price in a new buy / sell.

### 2.4 Transactions ledger (`/transactions`)

Replaces `Buy History` and `Sell History`. Buys and sells share one grid, with a type column.

**Toolbar** (wraps on mobile)

- Segmented control All · Buys · Sells.
- Date range picker.
- Where filter (multi-select combobox).
- Search box (product, set, note).
- "Show voided" toggle.
- Column visibility menu.
- Density toggle: Comfortable (44px rows) or Compact (32px).
- **Export CSV**: exports the current filter, visible columns, ISO dates and raw numbers.

**Columns**

| Column | Notes |
| --- | --- |
| ☐ | Row select |
| Date | yyyy-mm-dd, sortable |
| Type | Buy/Sell badge |
| Where | Supplier or customer/platform |
| Product | Name + number, sticky column. The variant is a separate column (not the legacy `Name (Holofoil)` cell). |
| Set | — |
| Variant | Normal / Reverse Holo / Holofoil / Poké Ball / Master Ball |
| Qty | — |
| Price/Item | — |
| Market | — |
| % of market | Price/Item ÷ Market, read-only, `—` when there's no market price. Replaces the sheet's `%` column. The background color follows the user's limits (§ 2.9, Market colors); it stays uncolored until they load. |
| Total | Qty × Price/Item, read-only |
| Note | — |
| By | Avatar + name, hidden by default |
| ⋯ | Row actions |

**Grid behaviour** (TanStack Table plus row virtualization above 200 rows)

- Sticky header, sticky first two columns, and a footer row with Σ Qty and Σ Total for the filtered set. The grid scrolls inside its own container.
- Sort: click a header, or Enter on a focused header. Shift adds a secondary sort. `aria-sort` is set.
- Per-column filters live in the header menu (text contains, number range, date range, value list).
- Cell navigation uses the grid pattern (`role="grid"`): arrows move, Home/End go to the row ends, PgUp/PgDn page.
- **Inline edit** (editors) covers Date, Where, Variant, Qty, Price/Item, Market and Note.
  - Enter or F2 or typing starts the edit. Enter commits and moves down. Tab commits and moves right. Esc cancels.
  - Validation is inline: the cell gets a red ring plus a tooltip, for example "Quantity must be more than 0." or "Price must be a number of 0 or more.", and the row isn't saved.
  - Saves are optimistic. On failure the value reverts, the cell is marked, and a toast shows the error.
  - Product and Set aren't edited inline. **Edit…** opens the drawer.
- **Bulk select**: click the checkbox, Space on a row, or Shift+click for a range. ⌘A selects all filtered rows.
  - A bulk bar floats bottom-center (fixed height, so it doesn't push the grid) with: `N selected · Total $X`, Change where, Change date, Void, Export, Clear.
- **Void** (soft delete) from the row menu, the bulk bar, or ⌘⌫ on a selected row.
  - No confirmation for a single row. Toast "Voided 1 transaction." with **Undo** for 10s (⌘Z also undoes).
  - Bulk voids over 10 rows go through a confirm dialog: "Void N transactions? They stay in the ledger as voided and stop counting toward inventory."
  - Voided rows are hidden by default. With "Show voided" on, they show struck through and muted with a "Voided" badge, and the row menu offers **Restore**.
- Row actions: Edit…, Duplicate (opens a prefilled drawer), Check price, Void/Restore, View history (audit log of edits).

**States**

- **E**: "No transactions yet. Log a buy to get started." with **New buy** and **Import from sheet** (admin).
- **E filtered**: "No transactions match these filters." with **Clear filters**.
- **L**: 12 skeleton rows at the current density, with the header rendered.
- **X**: "Couldn't load transactions." with **Retry**.

**Shortcuts**: `/` search, `N B` / `N S` new, Enter edit, Space select, ⌘A select all, ⌘⌫ void, ⌘Z undo, `E` export.

### 2.5 New Buy / Sell (drawer)

- Right drawer: 480px on `≥ md`, full-screen sheet on mobile. The URL is `/transactions/new`, and Esc or Close returns to the previous route.
- If the form is dirty, closing asks "Discard this transaction?" with Keep editing / Discard.

**Header**

- Segmented **Buy | Sell** (`role="radiogroup"`; arrow keys switch). Buy uses the buy tone and Sell the sell tone, on the badge and the save button.
- Switching type keeps every field except Where, which is cleared when its value isn't valid for the new type.

**Product search block**

- Search input "Name or name + number" with a **Search** button. It searches on Enter or the button only. Below it: a status line (`role="status"`, `min-h-5`), the results list and Load more, plus "Quota left: x/hr · y/day".
- The catalog autocomplete runs as you type (local, free). Matches show first under "In catalog". The "Search PokeWallet" row appears under them.
- Result rows show name, number, set and rarity, plus a "Sealed" badge. Rows are buttons, so Enter or Space picks one.
- Picking a result fills:
  - **Product name**: `Name 199/165` with numbers padded, or the name alone for sealed.
  - **Set**: the card's set, cleared if the card has none.
  - **Variant**: the first priced variant in Normal → Holofoil → Reverse Holo order, else Normal.
  - **Market price**: the TCGplayer market price for that variant.
- A preview card (thumbnail `aspect-[63/88] w-16`, reserved, one image) shows name, set, number and "View on TCGplayer ↗". The link is never stored as data.
- A search failure clears the old results and Load more. The manual fields keep working.

**Variant → price rules** (from the sheet's Trade Form)

- TCGplayer `Normal` / `Holofoil` / `Reverse Holofoil` map to Normal / Holofoil / Reverse Holo. Any other sub-type maps to Normal, and Normal falls back to the first unmapped sub-type (for example a sealed product's only price).
- Changing Variant sets Market price to that variant's price, or clears it when the variant has none.
- Once the user types in Market price, it is user-owned. Variant changes no longer touch it. The hint "Edited, won't follow variant" appears with a reset icon that restores auto mode.
- If the price is still loading when Variant changes, the user's variant wins. Market price fills with that variant's price when it arrives, or clears.
- Typing in Product name after a pick removes the preview and link. Set, Variant and Market price stay.

**Fields**

| Field | Control | Rules |
| --- | --- | --- |
| Set | Combobox, creatable. PokeWallet EN/JA sets newest first, deduped, plus catalog sets. | Required |
| Product name | Text, maxlength 200 | Required |
| Variant | Select: Normal, Reverse Holo, Holofoil, Poké Ball, Master Ball | Default Normal |
| Price/Item (buy) / Sell price/Unit (sell) | MoneyInput | Required, 0–1e9 |
| Market price | MoneyInput, optional | 0–1e9 |
| Qty | QtyInput with steppers | Required, integer > 0, default 1 |
| Where (Supplier) / Customer / Platform | Combobox from Settings → Locations (suppliers for buys, customers/platforms for sells). "Add "<text>"" creates one (editor+). | Optional |
| Date | DatePicker | Default today, local time |
| Note | Textarea, 2 rows, maxlength 1000 | — |

- **Sell extras**: the Product field shows in-stock qty ("12 in stock"). Selling more than in stock shows a warning, not a block: "Only 12 in stock. Inventory will go negative."
- **Live total** (sticky above the footer, `aria-live="polite"`): `Total $X` (qty × price). Buys also show `vs market −8.0%` when a market price is set. Sells also show `Est. profit $Y` from the avg buy cost.

**Footer** (sticky)

- **Save** (⌘Enter) in the type tone, and **Save & add another** (⌘⇧Enter).
- While saving: the button reads "Saving…", keeps its width, and the form is `aria-busy`.
- Success: toast "Saved." with **View** and **Undo**.
  - Save closes the drawer.
  - Save & add another keeps the drawer open and resets name, set, prices, note, preview and qty (to 1) and variant (to Normal). It keeps type, date, Where and the search results, and focuses search.

**Errors**

- On submit with missing required fields: field-level "Required." on each one plus the summary "Please fill in all required fields!". Focus moves to the first invalid field.
- Server errors are shown verbatim when safe: "Quantity must be more than 0.", "Price must be a number of 0 or more.", "Invalid transaction."
- Concurrency: "Another update is running. Try again in a moment." The form stays filled.
- PokeWallet errors (no key, quota, offline) appear under Search. Typing a name and set by hand and saving still works.

### 2.6 Conversions (`/conversions`, drawer `/conversions/new`)

**List**

- Grid with: Date, From product, From qty, To product, To qty, Cost transferred, Unit cost after = cost ÷ to qty, Note, By.
- One conversion with N targets renders as a parent row that expands to N target rows.
- Void with Undo, as in the ledger. Voiding reverses its stock effect.
- **E**: "No conversions yet. Use Convert when you open a box or split a bundle." with **Convert**.

**Form** (drawer, same shell as § 2.5)

- Date (default today).
- **From**: product combobox (catalog, showing "N in stock") and From qty (integer > 0).
- The source cost basis shows read-only: `From qty × avg buy cost = $X`.
- **To** lines: repeatable rows of Product (combobox, creatable), To qty, Cost transferred ($, ≥ 0, default 0) and computed Unit cost.
  - The first line is always present. **Add target** (`+`, or ⌘Enter inside the last line) adds one, up to 10. Each line from the second on has a remove button (`aria-label="Remove target N"`), and focus moves to the previous line's product field.
  - Lines are stacked cards on mobile and table rows on `≥ md`.
- **Allocation summary** (live): `Allocated $Y of $X source cost`. When Y ≠ X it shows a warning "Allocated cost differs from the source cost basis by $Z." It warns but doesn't block. **Split evenly** and **Split by market value** buttons fill the cost fields.
- Note: placeholder "Opening box, splitting packs…".
- Save / Save & add another. Success toast: "Conversion recorded successfully!"

**Errors** (reused copy)

- "Please fill in the Source Product details!"
- "Please enter at least 1 Target Product!" (no line has both name and qty)
- "From quantity must be more than 0."
- "Target N quantity must be more than 0."
- A server error shows `Error: <message>` and keeps the form filled.

Inventory is computed, so the legacy "Run Update Inventory" failure path no longer exists.

### 2.7 Inventory (`/inventory`)

Computed live from non-voided buys, sells and conversions. It replaces the Update Inventory rebuild, so there's no manual refresh.

**Toolbar**: search, Group by (Set · Product type · None), "Low stock only", "Hide zero stock" (on by default), Export CSV.

**Columns**

| Column | Format |
| --- | --- |
| Product | Sticky. Thumbnail 24×34. |
| Set (category) | — |
| In stock | `#,##0`. Negative values show in the loss color with a warning icon and the tooltip "More sold than bought. Check the ledger." |
| Avg buy cost | `$#,##0.00` = Σ buy cost in ÷ Σ qty in (conversion cost in included) |
| Cost basis | In stock × avg buy cost |
| Market | TCGplayer market, from the catalog's cached price. "Prices as of" in the tooltip. |
| Value at market | In stock × market |
| Unrealized P/L | Value at market − cost basis |
| Sold qty | `#,##0` |
| Avg sold price | `$#,##0.00` |
| Realized profit | (avg sold − avg buy) × sold qty |
| Margin | `0.00%` = (avg sold − avg buy) ÷ avg sold |

- **Grouping**: collapsible group header rows (`aria-expanded`) with subtotals for In stock, Cost basis, Value at market and Unrealized P/L. A grand total footer is sticky at the bottom.
- **Row actions**: Check price, Refresh market price (one PokeWallet call, with the quota shown in a confirm tooltip), New buy, New sell, Convert from this, Open in Catalog.
- **States**
  - **E**: "No stock yet. Inventory fills in as you log buys."
  - **L**: skeleton rows.
  - **X**: "Couldn't calculate inventory." with **Retry**.
  - Items without a market price show `—` in Market and Value at market and are left out of market totals. The footer then notes "N items have no market price."

### 2.8 Catalog (`/catalog`, `/catalog/:id`)

Replaces `Product List` and `Sealed List`, and is the source of the combobox suggestions.

- **Grid**: image, name, number, set, type (Card/Sealed), variants seen, PokeWallet link status (Linked / Not linked), low-stock threshold (inline editable), in stock, last market price + as-of.
- **Actions**: Link to PokeWallet (search drawer, one result picked), Merge duplicates (pick 2+, choose the survivor, confirm; transactions are re-pointed), Archive.
  - Products with different variants need a **Final variant**. It is preselected only when the chosen PokeWallet card has exactly one priced variant. The review warns that average cost is recalculated over all buys.
- New catalog entries are created implicitly when a transaction uses an unknown name+set, and get the badge "New".
- **Detail page**: header with image and price blocks (same `PriceBlock` as § 2.3), stock card, and a mini ledger of every transaction and conversion touching this product.
- **E**: "Your catalog is empty. Products appear here when you log a buy or import your sheet."

### 2.9 Settings

Settings uses a left sub-nav (tabs on mobile). It lists only the pages that the role may open. `/settings` opens Locations for admins and Market colors for everyone else.

**Market colors** (every role)

- Two cards, **Buys** and **Sells**, each with its own Save and Reset to default. Each row shows a color and its upper limit in percent; the last color shows the remaining range.
- A badge says "Your limits" or "Default".
- Errors sit under the limit: "Enter a number from 0 to 1000, with at most one decimal." or "Must be higher than the limit before it (40%)."
- Reset asks first, because it deletes the user's limits.

**Locations**

- Two lists: **Suppliers** (buy "Where") and **Customers / Platforms** (sell).
- Add inline, rename inline, drag to reorder (with keyboard reorder via ⌥↑/⌥↓ and handle buttons), archive. Archived entries stay on old transactions.
- **E**: "No suppliers yet." / "No customers or platforms yet."

**Users & roles** (admin)

- Table: name, email, role select (Viewer · Editor · Admin), status (Active / Invited / Deactivated), last active.
- **Invite** dialog: email and role.
- The last admin can't be demoted or deactivated: "At least one admin is required."

**Users** (admin)

- Table: user, entry count, rate per entry, amount owed, paid, remaining. Counts include all non-voided transactions, including imports.
- **Manage pay** sets the rate and currency (VND by default; USD is also available), then records dated payments in that currency. Payment history supports corrections.
- A user's currency cannot change after the first payment so balances never combine unlike currencies.

**Integrations → PokeWallet** (admin)

- Status row: "Configured" or "Not set", "Last checked <time>: valid / rejected", and the quota "N/hr · M/day left".
- **Replace key** opens a password input (write-only, never prefilled; there's no endpoint that returns the key). It has **Save** and **Test**.
- Messages: "API key saved." / "No key entered. The API key was not changed." / "PokeWallet rejected the API key." Saving a new key clears the stored quota.
- Help text: "Free tier: 100 requests/hour, 1,000/day. Searches and card details are cached for 15 minutes, sets for 6 hours and images for 30 days."

**Integrations → TCGplayer thumbnails** (admin)

- One checkbox, "Show TCGplayer thumbnails in price checker results", off by default. Turning it on saves and reloads the page; turning it off saves and says "Thumbnails are off."
- Help text: each person's browser contacts TCGplayer, so TCGplayer sees their IP address, browser and any TCGplayer cookies it sends; the pictures use no PokeWallet requests. TCGplayer's terms require written permission to use its material, and the person who turns it on is responsible for having it.

**Import from sheet** (admin): a 5-step wizard (`Stepper`, steps listed with `aria-current="step"`):

1. **Source**
   - Upload a CSV, or paste from the clipboard (TSV from Sheets).
   - Choose the tab type: Buy History, Sell History, Conversions, Product List, Sealed List, or Config (locations).
2. **Header row**
   - Pick the header row and the first data row (defaults: header row 3, data from row 4 for the history tabs).
3. **Map columns**
   - One row per target field, each with a select of source columns and a sample value.
   - Auto-map by header synonyms: Date, Where (`where`/`market`/`supplier`/`source`), Customer (`customer`/`buyer`/`sell`), Product name, Category→Set, Qty, Price/Item, Market Price, Total, Note.
   - Columns whose header contains `%` are skipped by default.
   - `Name (Holofoil)` product cells are split into name + variant (toggle, on by default).
   - A blank qty counts as 1, matching the legacy Update Inventory. Total is always qty × price.
4. **Preview**
   - The first 50 mapped rows in a read-only grid, with counts: `N rows · V valid · W warnings · E errors`.
   - Row errors and row warnings are listed above the grid, each with its row number, in lists that scroll on their own (at most 500 entries each).
   - A Total cell that differs from qty × price is a warning with both amounts. A Total with a blank price is an error.
   - Error cells are outlined, and the reason shows on focus.
   - A filter switches between "Only problems" (errors, warnings and duplicates) and "All rows".
   - Duplicates of already imported rows (same date+product+qty+price+where) are flagged and skipped by default.
5. **Import**
   - A progress bar (determinate), then the summary "Imported N rows, skipped M." with a **Download skipped rows (CSV)** link.
   - The import is one batch. **Undo import** stays available on the Settings → Import history list.
   - The undo confirmation names the file, tab, date and importer, and states the ledger rows removed and the catalog products archived or kept. The confirm button stays disabled until those counts load.

Wizard states:

- The Next button is disabled until the step is valid.
- Back keeps the mapping.
- Leaving mid-wizard prompts "Discard this import?".
- **X** parse error: "Couldn't read this file. Export the tab as CSV from Google Sheets (File → Download → CSV) and try again."

## 3. Design tokens

Values are HSL channels for shadcn-style `hsl(var(--x) / <alpha>)`. Contrast was checked against `--background` and `--card`.

```css
:root {
  --background: 0 0% 100%;          /* #ffffff */
  --foreground: 222 47% 11%;        /* #0f172a  16.1:1 */
  --card: 0 0% 100%;
  --card-foreground: 222 47% 11%;
  --popover: 0 0% 100%;
  --popover-foreground: 222 47% 11%;
  --muted: 210 40% 96%;             /* #f1f5f9  surface */
  --muted-foreground: 215 19% 35%;  /* #475569  7.5:1 on white, 6.9:1 on muted */
  --subtle: 210 40% 98%;            /* page bg behind cards */
  --border: 214 32% 85%;            /* dividers */
  --input: 215 16% 57%;             /* #8592a3 field borders 3.1:1 */
  --ring: 224 76% 48%;
  --primary: 224 76% 48%;           /* #1d4ed8  6.7:1 */
  --primary-foreground: 0 0% 100%;
  --secondary: 210 40% 96%;
  --secondary-foreground: 222 47% 11%;
  --accent: 214 95% 93%;            /* hover/selected row bg */
  --accent-foreground: 224 76% 30%;
  --buy: 163 94% 24%;               /* #047857  5.5:1 */
  --buy-soft: 152 76% 94%;
  --sell: 345 83% 41%;              /* #be123c  6.2:1 */
  --sell-soft: 356 100% 96%;
  --convert: 263 70% 50%;           /* #6d28d9  7.1:1 */
  --convert-soft: 270 100% 97%;
  --gain: 163 94% 24%;
  --loss: 0 72% 42%;                /* #b91c1c  6.5:1 */
  --warning: 26 90% 37%;            /* #b45309  5.0:1 */
  --warning-soft: 48 100% 94%;
  --destructive: 0 72% 42%;
  --destructive-foreground: 0 0% 100%;
  --skeleton: 214 32% 91%;
}

@media (prefers-color-scheme: dark) {
  :root:not([data-theme="light"]) { /* same block as [data-theme="dark"] */ }
}
:root[data-theme="dark"] {
  --background: 222 47% 7%;         /* #0b1120 */
  --foreground: 214 32% 91%;        /* #e2e8f0  14.8:1 */
  --card: 222 40% 10%;              /* #0f172a-ish */
  --card-foreground: 214 32% 91%;
  --popover: 222 40% 12%;
  --popover-foreground: 214 32% 91%;
  --muted: 217 33% 15%;
  --muted-foreground: 215 20% 65%;  /* #94a3b8  7.2:1 */
  --subtle: 222 47% 5%;
  --border: 217 25% 22%;
  --input: 215 16% 42%;             /* 3.2:1 */
  --ring: 213 94% 68%;
  --primary: 213 94% 68%;           /* #60a5fa  7.9:1 */
  --primary-foreground: 222 47% 7%;
  --secondary: 217 33% 17%;
  --secondary-foreground: 214 32% 91%;
  --accent: 217 50% 20%;
  --accent-foreground: 213 94% 80%;
  --buy: 158 64% 52%;               /* #34d399 */
  --buy-soft: 164 86% 12%;
  --sell: 351 95% 71%;              /* #fb7185 */
  --sell-soft: 343 60% 14%;
  --convert: 255 92% 76%;           /* #a78bfa */
  --convert-soft: 263 50% 16%;
  --gain: 158 64% 52%;
  --loss: 0 91% 71%;                /* #f87171 */
  --warning: 43 96% 56%;            /* #fbbf24 */
  --warning-soft: 32 60% 12%;
  --destructive: 0 72% 51%;
  --destructive-foreground: 0 0% 100%;
  --skeleton: 217 33% 17%;
}
```

The theme toggle in the user menu offers System / Light / Dark and sets `data-theme` on `<html>`. `body` uses `bg-background text-foreground`.

```ts
// tailwind.config.ts (extend)
export default {
  darkMode: ['class', '[data-theme="dark"]'],
  theme: {
    extend: {
      colors: Object.fromEntries(
        ['background','foreground','card','card-foreground','popover','popover-foreground','muted','muted-foreground',
         'subtle','border','input','ring','primary','primary-foreground','secondary','secondary-foreground','accent',
         'accent-foreground','buy','buy-soft','sell','sell-soft','convert','convert-soft','gain','loss','warning',
         'warning-soft','destructive','destructive-foreground','skeleton']
          .map((k) => [k, `hsl(var(--${k}) / <alpha-value>)`]),
      ),
      fontFamily: {
        sans: ['Inter Variable', 'Inter', 'ui-sans-serif', 'system-ui', 'sans-serif'],
        mono: ['JetBrains Mono', 'ui-monospace', 'SFMono-Regular', 'monospace'],
      },
      fontSize: {
        '2xs': ['0.6875rem', { lineHeight: '1rem' }],      // 11 badges, kbd
        xs:   ['0.75rem',   { lineHeight: '1rem' }],       // 12 meta, muted lines
        sm:   ['0.8125rem', { lineHeight: '1.25rem' }],    // 13 grid cells, inputs
        base: ['0.875rem',  { lineHeight: '1.375rem' }],   // 14 body
        md:   ['1rem',      { lineHeight: '1.5rem' }],     // 16 section titles; mobile inputs (prevents iOS zoom)
        lg:   ['1.125rem',  { lineHeight: '1.625rem' }],   // 18 drawer titles
        xl:   ['1.25rem',   { lineHeight: '1.75rem' }],    // 20 Market price
        '2xl':['1.5rem',    { lineHeight: '2rem' }],       // 24 page titles
        '3xl':['1.875rem',  { lineHeight: '2.25rem' }],    // 30 KPI values
      },
      borderRadius: { sm: '4px', md: '6px', lg: '8px', xl: '12px' },
      boxShadow: {
        e1: '0 1px 2px 0 rgb(15 23 42 / 0.06)',                                         // cards, chips
        e2: '0 4px 12px -2px rgb(15 23 42 / 0.10), 0 2px 4px -2px rgb(15 23 42 / 0.06)', // popover, bulk bar
        e3: '0 16px 40px -8px rgb(15 23 42 / 0.20)',                                    // drawer, dialog, palette
      },
      transitionDuration: { fast: '120ms', base: '180ms', slow: '240ms' },
      transitionTimingFunction: {
        out: 'cubic-bezier(0.2, 0, 0, 1)',      // enter
        in: 'cubic-bezier(0.4, 0, 1, 1)',       // exit
        'in-out': 'cubic-bezier(0.4, 0, 0.2, 1)',
      },
      spacing: { 'row-compact': '32px', 'row': '44px', 'topbar': '56px', 'sidebar': '240px', 'rail': '56px' },
      aspectRatio: { card: '63 / 88' },
    },
  },
};
```

| Token use | Rule |
| --- | --- |
| Spacing | Tailwind 4px scale. Page gutter `px-4` (16px) on mobile, `md:px-6`, `xl:px-8`. Card padding `p-4`. Form field gap `gap-4`, label-to-input `gap-1.5`. |
| Numbers | `tabular-nums` on every money, qty and % cell. Muted price lines use `text-xs text-muted-foreground`. |
| Motion | Hover/press: `fast`. Popover, dropdown, chevron: `base`, `out`. Drawer and dialog: `slow`, `out` on enter and `in` on exit, translating ≤ 16px plus opacity. Toast: `base`. Skeleton pulse: 1.5s opacity loop, disabled under `motion-reduce`. |
| Elevation | e1 for in-page surfaces, e2 for floating UI, e3 for modal layers. Dark mode adds a `border` instead of relying on shadows. |
| Hit targets | ≥ 40px on desktop and ≥ 44px on touch (`pointer: coarse`). Icon buttons are 32px visually and pad their hit area out to 40/44. |

## 4. Component inventory

Built on shadcn/Radix where noted. Each component ships with loading and disabled states, a focus-visible ring, and dark mode.

| Component | Base | Notes |
| --- | --- | --- |
| `AppShell` | — | Sidebar/rail/bottom-tab switch by breakpoint, skip link "Skip to content" |
| `SidebarNav`, `BottomTabBar` | — | `aria-current`, collapsible, tooltips in rail mode |
| `TopBar` | — | Title, palette trigger, `NewSplitButton`, `QuotaBadge`, `UserMenu` (theme, sign out) |
| `CommandPalette` | cmdk + Dialog | Groups from § 1; PokeWallet item never auto-runs |
| `ShortcutSheet`, `Kbd`, `useHotkeys` | Dialog | Sequence keys (`G D`), ignores inputs, platform-aware ⌘/Ctrl labels |
| `PageHeader` | — | Title, description, actions slot; wraps on mobile |
| `KpiTile` | Card | Value, delta (sign + icon + color), sub-line, skeleton |
| `ActivityList`, `LowStockList` | — | Fixed row heights |
| `DataGrid` | TanStack Table + Virtual | Sticky header/columns, sort, column filters, density, column visibility, footer totals, `role="grid"` keyboard model, selection, row actions, inline edit, CSV export |
| `EditableCell` variants | — | `TextCell`, `NumberCell`, `MoneyCell`, `DateCell`, `SelectCell`, `ComboboxCell`; error ring + tooltip |
| `BulkActionBar` | — | Fixed bottom-center, `role="toolbar"`, count + total |
| `FilterChip`, `SortChip`, `FilterTag`, `FilterPanel` | — | § 2.3 behaviour, including the focus handoff on tag removal |
| `SegmentedControl` | Radix ToggleGroup | Buy/Sell, periods, All/Buys/Sells |
| `ProductSearch` | — | Explicit-submit PokeWallet search plus local catalog autocomplete, results, Load more, status, quota |
| `ProductResultRow` | — | Thumbnail slot, Sealed badge, headline price |
| `ProductPreview` | — | Thumbnail, meta, TCGplayer link |
| `CardImage` | — | `aspect-card`, skeleton, `loading="lazy"`, fallback "Image unavailable." ("No image" under 64px), `alt="<name> <number>"` |
| `PriceBlock` | — | Market headline, Low · Mid · High line, Direct Low line, "Prices as of", Copy, `UsePriceButton` |
| `PriceExplainerPopover` | Radix Popover | Copy from § 2.3, focus return |
| `QuotaIndicator` / `QuotaBadge` | — | "Quota left: N/hr · M/day"; warning tone below 10/hr |
| `MoneyInput`, `QtyInput`, `PercentText`, `Money` | — | `inputmode="decimal"`/`numeric`, bounds, `tabular-nums`, sign formatting |
| `Combobox` (creatable) | Radix Popover + cmdk | Set, Where, Product; "Add "<text>"" item |
| `DatePicker`, `DateRangePicker` | Radix Popover | Typed input is the primary path, calendar optional |
| `Drawer` / `Sheet` | Radix Dialog | Right drawer `≥ md`, full screen `< md`, dirty-check on close |
| `TransactionForm`, `ConversionForm` | — | § 2.5 / § 2.6, sticky footer, live total |
| `TargetLineList` | — | Add/remove lines with focus management, max 10 |
| `AllocationSummary` | — | Allocated vs source cost, split helpers |
| `Dialog`, `ConfirmDialog` | Radix AlertDialog | Destructive variant |
| `Toast` | Radix Toast / sonner | `role="status"`, Undo action, 4s default / 10s with Undo, pauses on hover/focus |
| `EmptyState`, `ErrorState` | — | Icon, title, body, primary action; `ErrorState` has Retry |
| `Skeleton`, `SkeletonRows` | — | Exact target dimensions |
| `ProgressLine` | — | 2px reserved slot, indeterminate; `aria-hidden` (the status line announces) |
| `StatusLine` | — | `role="status" aria-live="polite"`, `min-h-5` |
| `Badge` | — | Buy, Sell, Convert, Voided, Sealed, New, role badges; text label always present |
| `Stepper`, `FileDropzone`, `ColumnMapper`, `ImportPreviewGrid` | — | § 2.9 wizard |
| `ApiKeyField` | — | Write-only password input, Save, Test, status |
| `RoleGate` | — | Hides children for insufficient role |
| `Tooltip` | Radix Tooltip | Delay 300ms; never the only source of required info |

## 5. Copy: key messages

Strings reused from the current tool are marked ●; ◐ marks one adapted from it (the menu path is replaced).

| Context | Message |
| --- | --- |
| Search < 3 chars | ● Type at least 3 characters. |
| Search empty submit | ● Enter something to search for. |
| No results | ● No cards found. / ● No products found. |
| Filters hide everything | No cards match these filters. |
| Ambiguous set code | ● That set code matches several sets. Pick the set from the Set dropdown instead. |
| Card without prices (detail) | ● No TCGplayer prices. |
| Variant without price (form hint) | ● No TCGplayer price for this product. |
| Card not found | ● Card not found. / ● Not found on PokeWallet. |
| Image failed | ● Image unavailable. |
| Copy success | ● Copied 2.50. |
| Copy fallback | ● Press Ctrl+C (⌘C on Mac) to copy the selected price. |
| Price date | ● Prices as of Dec 27, 2025 |
| Explainer | ● About these prices (full text in § 2.3) |
| No API key | ◐ No PokeWallet API key set. Ask an admin to add it in Settings → Integrations. |
| Bad API key | ◐ PokeWallet rejected the API key. Ask an admin to update it in Settings → Integrations. |
| Hourly quota | ● Hourly PokeWallet quota used up. Try again later. |
| Daily quota | ● Daily PokeWallet quota used up. Try again tomorrow. |
| Offline | ● Could not reach PokeWallet. Check your connection and try again. |
| PokeWallet 5xx | ● PokeWallet is having trouble. Try again later. |
| PokeWallet 400 | ● PokeWallet rejected the request. Check the search text and filters. |
| Search too long | ● Search text is too long. |
| Key saved / blank | ● API key saved. / ● No key entered. The API key was not changed. |
| Trade missing fields | ● Please fill in all required fields! |
| Qty ≤ 0 | ● Quantity must be more than 0. |
| Bad price | ● Price must be a number of 0 or more. |
| Trade saved | Saved. (replaces "✓ Saved Successfully!", which is shown as a toast) |
| Conversion missing source | ● Please fill in the Source Product details! |
| Conversion no target | ● Please enter at least 1 Target Product! |
| Conversion qty | ● From quantity must be more than 0. / Target N quantity must be more than 0. |
| Conversion saved | ● Conversion recorded successfully! |
| Server error (forms) | ● Error: <message> |
| Concurrent write | ● Another update is running. Try again in a moment. |
| Oversell warning | Only N in stock. Inventory will go negative. |
| Void | Voided N transaction(s). [Undo] |
| Bulk void confirm | Void N transactions? They stay in the ledger as voided and stop counting toward inventory. |
| Unsaved drawer | Discard this transaction? [Keep editing] [Discard] |
| Ledger empty | No transactions yet. Log a buy to get started. |
| Inventory empty | No stock yet. Inventory fills in as you log buys. |
| Catalog empty | Your catalog is empty. Products appear here when you log a buy or import your sheet. |
| Panel load failure | Couldn't load this panel. [Retry] |
| Session expired | Your session expired. Sign in again to continue. (Form drafts are kept in sessionStorage and restored after sign-in.) |
| No permission | You don't have permission to do that. Ask an admin for editor access. |
| Import parse error | Couldn't read this file. Export the tab as CSV from Google Sheets (File → Download → CSV) and try again. |
| Last admin | At least one admin is required. |

## 6. Open assumptions (Level 1, reversible)

- The sheet's `%` column is assumed to show Price/Item ÷ Market, so the column is read-only and can be hidden.
- Auth is Google OIDC; only the first sign-in on an empty database self-provisions as admin, and later users require an admin invite (see docs/architecture.md).
- The default low-stock threshold is 1, set per product in Catalog.
- Conversions allow up to 20 targets (the legacy limit was 3; decided by lead, matches docs/architecture.md).
- Inventory market values use the catalog's last cached TCGplayer price. Refreshes are explicit, to protect the quota.
