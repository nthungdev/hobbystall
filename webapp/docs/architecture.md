# HobbyStall web app: architecture

This app replaces a Google Sheet and its Apps Script tools with a Postgres-backed web app in `webapp/`. "The sheet" and "legacy" below mean that tool. Its pure logic is kept in `packages/shared/test/legacy/`, and the app must behave like it. Inventory is computed live from the ledger, so there is no "Update Inventory" step. This file covers the API, data and infrastructure. Screens, routes, tokens and copy are in `ux-spec.md`; when they disagree, `ux-spec.md` wins on frontend routes, and this file wins on API paths.

## Decisions (lead, Level 1, reversible)

| # | Decision |
|---|---|
| D1 | A new multi-target conversion has one header, so `from_qty` is subtracted **once**. Imported legacy Conversions rows each become a one-line conversion, so historical totals match the sheet exactly (the legacy code subtracted `fromQty` once per target row). |
| D2 | Quantities are whole numbers only. An import row with a fractional quantity is a row error. |
| D3 | A conversion can have up to 20 targets (`MAX_CONVERSION_TARGETS = 20`). |
| D4 | Negative stock on a sell or convert returns a `NEGATIVE_STOCK` warning and is not blocked, as in the sheet. |
| D5 | Sign-in uses server-side Google OIDC. On an empty database, the first verified Google account becomes admin, or only `FIRST_ADMIN_EMAIL` when it is set; subsequent accounts require an active invite matching Google's verified email. Roles are admin / editor / viewer. |
| D6 | Stack: pnpm workspace; `apps/api` (Node 22, Hono, Drizzle, Postgres 16, zod); `apps/web` (React 18, Vite, TS, Tailwind, Radix/shadcn, TanStack Query/Table, lucide-react, cmdk, recharts); `packages/shared` (zod schemas, types, pure logic ported to TS). |

## Semantics to preserve (from the existing code)

1. **Cost basis: all-time weighted average** (`InventoryLogic.aggregateInventory`/`inventoryRows`, legacy `updateInventory`).
   - `avgBuyCost = (buyCost + convertedInCost) / (buyQty + convertedInQty)`.
   - Converted-out cost is not subtracted.
   - `inventoryValue = inStock × avgBuyCost`.
   - `totalProfit = (avgSoldPrice − avgBuyCost) × sellQty`.
   - `margin = avgSoldPrice > 0 ? (avgSoldPrice − avgBuyCost)/avgSoldPrice : 0`.
   - A product is listed when `qtyIn > 0 || sellQty > 0 || convertedOutQty > 0`.
   - Negative stock is allowed.
2. **Product identity is the normalized display name, variant included.**
   - `normalizeKey` lowercases and collapses whitespace.
   - The display name is `Name (Variant)` unless the variant is `Normal`.
   - The importer splits the variant suffix with `PriceCheckerLogic.cleanSeedText` / `SEED_VARIANT_SUFFIXES`.
3. **Category comes from the first buy that has one** (sells and conversions never set it). The fallback shown is `'N/A'`.
4. **Quantities and totals.**
   - A blank import quantity counts as 1.
   - Quantities must be > 0.
   - Imported buy and sell total = qty × the unrounded sheet price, rounded to cents. The Total cell is never stored: a different value is a row warning, and a Total above 0 with a blank price is a row error. This departs from the sheet, whose Total cells could be stale.
   - New and edited rows use qty × unit_price.
   - Amounts are 0 ≤ x ≤ 1e9 (`CoreLogic.readAmount`, `MAX_AMOUNT`).
5. **Trade-form rules.** `TradeLogic.productName`, `padProductNumber`, `defaultVariant`, `marketPriceForVariant`, `setNameOptions` and the `VARIANTS` list carry over unchanged, and so do the validation messages (`validateTransaction`, `validateConversion`).
6. **Price Checker.** `PriceCheckerLogic.facets`, `filterCards`, `activeFilterTags`, `naturalCompare`, `sortCards`, the formatters, `priceAsOfLine`, `isSafeHttpsUrl`, `cleanSeedText` and `isQueryReady` carry over unchanged. Prices are USD only.
7. **PokeWallet normalization.** `PokeWalletLogic` URL builders, `normalizeCard`/`normalizeCardList`, `normalizeSets`, `parseReleaseDate`, `parseQuota`, `errorForStatus` and `LANGUAGE_OPTIONS` carry over unchanged.

## Feature parity

| Sheet feature | Web equivalent |
|---|---|
| Price Checker: search (≥ 3 characters, Load more, language), set browse, filters/sort chips/tags, card detail, explainer popover, copy | `/prices`, served by `/api/pokewallet/*`. Filtering and sorting run in the client using the shared logic, with state kept in the URL. |
| Insert price into a cell | **Use price**: opens New Buy/Sell pre-filled. In Catalog/Inventory, "Set market price" asks before overwriting a value. |
| Use the selected cell | **Check price** row action: `/prices?q=<cleanSeedText(name)>`. |
| Quota footer | `meta.quota` on every PokeWallet response, shown by `<QuotaFooter>`. Saving a new key clears it. |
| Trade form buy/sell | New Buy/Sell drawer, `POST /api/transactions`. |
| Config Where/Customer | `counterparties` table (supplier/customer). Editors can "+ Add new" inline. |
| Product List / Sealed List | `products` table and the Catalog grid. |
| Convert Inventory | Conversion drawer, `POST /api/conversions`. One DB transaction. |
| Update Inventory | Removed. The `inventory_summary` view is always current. |
| Document lock | Postgres transactions, plus `ON CONFLICT (name_key)` for find-or-create. |
| `CellText` formula escaping | Used only for CSV export (blocks CSV injection). |
| Header detection | `CoreLogic.detectColumns` with BUY/SELL keywords, used by the CSV importer. |
| API key in Script Properties | The `POKEWALLET_API_KEY` env var wins. Otherwise an admin can save one in Settings; it is stored AES-256-GCM encrypted in `settings`. The browser only sees `{configured, source}`. |

New capabilities: live inventory, and a per-product ledger with running stock. Server-side paged grids. A P&L dashboard. CSV import with dry-run preview, row errors, commit and revert per batch. CSV export. An audit trail. Void/unvoid and amend (void + replacement) instead of delete, with a 10 s Undo toast. Role-based access.

## Data model (Postgres 16, Drizzle `apps/api/src/db/schema.ts`)

- Money is `numeric(14,2)`; unit costs are `numeric(18,6)`; quantities are `integer`.
- `id` is `uuid default gen_random_uuid()`, except the audit log, which uses bigserial.
- Every table has `created_at timestamptz not null default now()`.
- Extensions: `citext`, `pgcrypto`, `pg_trgm`.

```text
users: id | email citext unique | display_name | google_subject text unique null until first sign-in | role user_role(admin|editor|viewer) default viewer
       | buy_market_limits, sell_market_limits jsonb null: four rising percents; null follows MARKET_PERCENT_*_LIMITS
       | disabled_at | last_login_at | updated_at
sessions: id text pk = sha256(token) hex (raw token only in cookie) | user_id fk cascade | expires_at | last_seen_at | ip inet | user_agent
          idx (user_id), (expires_at)
products: id | name text 1..200 (base name incl. padded number) | variant text default 'Normal' check in ('Normal','Reverse Holo','Holofoil','Poké Ball','Master Ball')
          | display_name generated (variant='Normal' ? name : name||' ('||variant||')') stored
          | name_key generated lower(regexp_replace(trim(display_name),'\s+',' ','g')) stored UNIQUE
          | category text null ≤200 | kind product_kind(card|sealed) default card | source product_source(manual|catalog|pokewallet|import)
          | set_name | card_number | rarity | pokewallet_card_id text null check '^[A-Za-z0-9_-]{1,128}$'
          | market_price numeric(14,2) null | market_price_at timestamptz null | low_stock_threshold int default 1
          | archived_at | updated_at
          idx gin(display_name gin_trgm_ops), (category), (pokewallet_card_id)
counterparties: id | kind (supplier|customer) | name ≤200 | archived_at | unique(kind, lower(name))
import_batches: id | kind (buy|sell|conversions|config|product_list|sealed_list) | filename | file_sha256 | status (previewed|committed|reverted|failed)
                | preview jsonb | row_count | error_count | created_by fk | committed_at | reverted_at ; idx (kind,file_sha256)
transactions (append-only): id | type (buy|sell) | occurred_on date | product_id fk | quantity int check >0 ≤1e9
                | unit_price numeric(14,2) 0..1e9 | total numeric(28,2) ≥0 | market_price numeric(14,2) null 0..1e9
                | counterparty_id fk null (supplier for buy, customer for sell; service-enforced) | note ≤1000 default ''
                | created_by fk | voided_at | voided_by | void_reason | replaces_id fk self | import_batch_id fk set null | source_row int
                idx (product_id) where voided_at is null, (occurred_on desc), (type,occurred_on), (counterparty_id), (import_batch_id)
conversions: id | occurred_on | from_product_id fk | from_qty int >0 | note | created_by | voided_* | replaces_id | import_batch_id | source_row
conversion_lines: id | conversion_id fk cascade | line_no smallint 1..20 | to_product_id fk | to_qty int >0
                | cost_transferred numeric(14,2) 0..1e9 default 0 | unit_cost_after numeric(18,6) generated (cost_transferred/to_qty) stored
                | unique(conversion_id,line_no) ; to_product_id <> from_product_id enforced in service
pokewallet_cache: key text pk ('pw:v1:'||sha256(url)) | kind (search|sets|set_cards|card|image) | body jsonb | bytes bytea | content_type
                | fetched_at | expires_at ; idx (expires_at). Hourly purge of rows expired > 7 d (stale rows kept for stale-on-error).
pokewallet_quota: id smallint pk check id=1 | hour_remaining | day_remaining | updated_at
price_snapshots: id bigserial | pokewallet_card_id | variant | market low mid high direct_low numeric(14,2) | price_updated_at | fetched_at
                idx (pokewallet_card_id, variant, fetched_at desc)
settings: key text pk | value jsonb | updated_by | updated_at   ('pokewallet_api_key' => {iv,tag,ciphertext}, key SETTINGS_ENCRYPTION_KEY)
audit_log: id bigserial | at | user_id null | action (e.g. transaction.create|transaction.void|import.commit|user.update|settings.pokewallet_key.set|auth.login_failed)
          | entity_type | entity_id | before jsonb | after jsonb | ip inet | request_id ; idx (entity_type,entity_id), (at desc), (user_id)
```

Inventory views (`drizzle/0001_inventory_views.sql`, custom migration):

```sql
create view inventory_movements as
  select product_id, occurred_on, 'buy'::text kind, id ref_id, quantity qty_in, total cost_in, 0 qty_out, 0::numeric revenue, 0 sell_qty
    from transactions where type='buy' and voided_at is null
  union all select product_id, occurred_on, 'sell', id, 0, 0, quantity, total, quantity
    from transactions where type='sell' and voided_at is null
  union all select c.from_product_id, c.occurred_on, 'convert_out', c.id, 0, 0, c.from_qty, 0, 0
    from conversions c where c.voided_at is null                       -- once per conversion (D1)
  union all select l.to_product_id, c.occurred_on, 'convert_in', c.id, l.to_qty, l.cost_transferred, 0, 0, 0
    from conversion_lines l join conversions c on c.id=l.conversion_id where c.voided_at is null;

create view inventory_summary as
with agg as (
  select product_id, sum(qty_in) qty_in, sum(cost_in) cost_in, sum(qty_out) qty_out, sum(sell_qty) sell_qty, sum(revenue) revenue,
         sum(case when kind='convert_out' then qty_out else 0 end) conv_out_qty
  from inventory_movements group by product_id)
select p.id product_id, p.display_name name, coalesce(p.category,'N/A') category,
  a.qty_in - a.qty_out in_stock,
  coalesce(a.cost_in/nullif(a.qty_in,0),0) avg_buy_cost,
  (a.qty_in - a.qty_out) * coalesce(a.cost_in/nullif(a.qty_in,0),0) inventory_value,
  a.sell_qty, coalesce(a.revenue/nullif(a.sell_qty,0),0) avg_sold_price,
  (coalesce(a.revenue/nullif(a.sell_qty,0),0) - coalesce(a.cost_in/nullif(a.qty_in,0),0)) * a.sell_qty total_profit,
  case when a.sell_qty>0 and a.revenue>0
       then (a.revenue/a.sell_qty - coalesce(a.cost_in/nullif(a.qty_in,0),0)) / (a.revenue/a.sell_qty) else 0 end profit_margin
from agg a join products p on p.id=a.product_id
where a.qty_in>0 or a.sell_qty>0 or a.conv_out_qty>0;
```

Dashboard profit for a period uses the current all-time `avg_buy_cost`, as the sheet does. The UI notes that past months can change.

## REST API (Hono, base `/api`)

**Response envelope.** Success: `{data, meta?: {page, pageSize, total, quota?: {hour, day}, stale?, totals?}}`. Error: `{error: {code, message, fields?}, requestId}`.

| Code | HTTP | Notes |
|---|---|---|
| `VALIDATION_ERROR` | 400 | Uses the legacy messages. |
| `UNAUTHENTICATED` | 401 | |
| `FORBIDDEN` | 403 | |
| `CSRF` | 403 | |
| `NOT_FOUND` | 404 | |
| `CONFLICT` | 409 | |
| `RATE_LIMITED` | 429 | |
| `POKEWALLET_QUOTA` | 429 | |
| `POKEWALLET_KEY_MISSING` | 503 | |
| `POKEWALLET_UPSTREAM` | 502 | Message from `errorForStatus`, with the menu path changed to "Settings → Integrations". |
| `INTERNAL` | 500 | Always "Something went wrong. Please try again." |

**Cross-cutting rules.**
- Every non-GET request needs the header `X-HobbyStall-CSRF: 1` and an `Origin` equal to `APP_ORIGIN` when the Origin header is present.
- The session cookie is `hobbystall_sid`: httpOnly, `Secure` when `COOKIE_SECURE`, SameSite=Lax, Path=/. It lasts 30 days absolute and expires after 7 days idle.
- Roles: V = viewer and above, E = editor and above, A = admin.
- Lists take `page` (≥ 1), `pageSize` (≤ 200, default 50) and `sort=field:asc|desc`.
- Text with a NUL character and days outside 0001-01-01 to 9999-12-31 get `VALIDATION_ERROR`, because Postgres cannot store them.
- A transaction or conversion that names a product by id locks the product, so it cannot land on a product that is being merged or archived by an import undo. A merged product gives 404. An archived product without ledger rows gives 409.
- When Postgres closes connections, for example on a restart, the API logs `database connection lost` and reconnects on the next query.

| Route | Role | Body / query → data |
|---|---|---|
| GET /auth/google · GET /auth/google/callback | public | Starts server-side OIDC code flow, validates state and Google ID token, links an invited account or creates the first admin on an empty database, then sets the session cookie |
| POST /auth/logout | V | → null |
| GET /auth/me | V | → `{user:{id,email,displayName,role}}` |
| GET, POST /users · PATCH /users/:id | A | create `{email,displayName,role}`; patch `{displayName?,role?,disabled?}`; 409 if it would remove the last admin |
| GET /pokewallet/search | V | `?q&page&lang` → `CardList{cards,page,total,totalPages,hasMore}`, plus `meta.quota` |
| GET /pokewallet/sets · /pokewallet/set-names | V | `PwSet[]` newest first · `string[]` |
| GET /pokewallet/sets/:setId/cards | V | `setId ^\d{1,12}$`, `?page&lang` → `CardList`; a disambiguation response becomes 400 |
| GET /pokewallet/cards/:id | V | `?lang` → `Card`; writes `price_snapshots` |
| GET /pokewallet/images/:id | V | image bytes (jpeg/webp/png only), `Cache-Control: private, max-age=86400` |
| GET /pokewallet/quota | V | `{hour,day,updatedAt}` |
| GET /products · /products/categories | V | `?q&kind&category&includeArchived` → `Product[]` paged · `string[]` |
| POST /products · PATCH /products/:id | E | `ProductDraft{name,variant,category?,kind,setName?,cardNumber?,rarity?,pokewalletCardId?,marketPrice?}`; a duplicate `name_key` → 409 with the existing id in `fields.id` |
| GET, POST /counterparties · PATCH /:id | V / E | `?kind` · `{kind,name}` · `{name?,archived?}` |
| GET /transactions · /transactions/:id | V | `?type&from&to&productId&counterpartyId&q&includeVoided` → `Transaction[]` with product and counterparty embedded |
| POST /transactions | E | `{type:'BUY'|'SELL',date?,product:{id}|ProductDraft,quantity,unitPrice,marketPrice?,counterpartyId?|counterpartyName?,note?}` → 201 `{transaction,stockAfter,warnings?}` |
| POST /transactions/:id/void · /unvoid · /amend | E / A / E | void `{reason?}`; unvoid → 409 if it was replaced; amend takes the POST body, voids the old row with reason "amended" and sets `replaces_id` |
| GET /conversions · /:id | V | `Conversion` with `lines` |
| POST /conversions | E | `{date?,fromProduct,fromQty,note?,targets:[{product,toQty,costTransferred?}] (1..20)}` → 201 `{conversion,warnings?}` |
| POST /conversions/:id/void · /unvoid | E / A | |
| GET /inventory | V | `?q&category&stock=all|positive|zero|negative|low&sort&productIds` → `InventoryRow[]`, plus `meta.totals`. `productIds` is up to 100 comma-separated ids |
| GET /inventory/:productId | V | `{row, movements:[{date,kind,refId,qtyDelta,amount,runningStock}]}` |
| GET /dashboard/summary · /timeseries · /top-products | V | `?from&to` · `&bucket=week|month` · `?metric=profit|revenue|value&limit≤50` |
| POST /imports | E | multipart `{kind, file ≤5 MB csv}` → 201 `ImportPreview{id,kind,rowCount,errorCount,errors[{row,message}],sample≤50,newProducts,newCounterparties,duplicateFile}` |
| GET /imports · /imports/:id · POST /imports/:id/commit · /revert | E,E,E,A | commit `{skipErrorRows}`; revert hard-deletes rows by `import_batch_id`, archives products only that import created and used (`products.created_at` = the `import.commit` audit row's `at`), and is audited |
| GET /imports/:id/revert-preview | A | `{rows, productsArchived, productsKept}`: what a revert would do now |
| GET /exports/:kind.csv | V | kind is transactions, conversions or inventory; uses `cellText` escaping and the sheet header names |
| GET /audit | A | paged, filterable |
| GET /settings · PUT, DELETE /settings/pokewallet-key | A | `{pokewallet:{configured,source:'env'|'db'|null},quota}`; PUT `{apiKey}` clears the quota |
| PUT /settings/thumbnails | A | `{tcgplayer}`; off by default, audited |
| GET /thumbnails | public | `{tcgplayer}`, and `X-Tcgplayer-Pictures: on` while it is on. nginx asks before it sends the page. The answer is kept for 10 s and dropped when the setting is saved; a database that fails or takes over 1 s counts as off |
| GET /market-limits · PUT, DELETE /market-limits/:side | V | side is buy or sell; the signed-in user's own color limits. PUT `{limits:[n,n,n,n]}`, DELETE resets to the default; each answers `{buy,sell}`, both `{limits,defaults,custom}`. Not audited, because admins read the audit log |
| GET /healthz · /readyz | public | `{ok}` · `{ok,db,migrations}`, 503 until ready |

**PokeWallet client.**
- Uses `fetch` with `X-API-Key` and `redirect:'manual'`, with an 8 s timeout.
- `parseQuota` runs on every response.
- Cache key and TTLs: `pw:v1:sha256(url)`. Search and cards 15 min, sets 6 h, images 30 d.
- A product merge takes the chosen card from an unexpired default-language search that returned it with a price, so the preview needs no second call. That search becomes the card's cache row, with the search's age.
- An in-process singleflight map stops duplicate in-flight requests.
- On 429, 5xx or a network error, it serves a stale cache row if one exists (`meta.stale=true`).
- If the stored `hour_remaining` is 0 and was recorded under an hour ago, it returns `POKEWALLET_QUOTA` without calling upstream.
- The base URL comes from `POKEWALLET_BASE_URL`.

## Layout

```text
webapp/
  package.json pnpm-workspace.yaml tsconfig.base.json vitest.workspace.ts .env.example .dockerignore .nvmrc
  docker-compose.yml docker-compose.e2e.yml README.md docs/
  packages/shared/src/{core,pokewallet,price-checker,trade,inventory,import,schemas,fixtures}/ + test/
  apps/api/  Dockerfile drizzle/ src/{index,app,env,logger}.ts src/{db,middleware,lib,pokewallet,services,routes}/ test/{unit,integration,helpers}/
  apps/web/  Dockerfile nginx/default.conf.template src/{lib,hooks,components/ui,components,features/*,mocks}/ test/
  e2e/       playwright.config.ts pokewallet-mock/ fixtures/ tests/smoke.spec.ts
```

Package names: `@hobbystall/shared` (TypeScript source; `exports` points at `src/index.ts`; tsup bundles it into the API), `@hobbystall/api`, `@hobbystall/web`, `@hobbystall/e2e`.

Importer service interfaces in `apps/api/src/services/`:
- `findOrCreateProduct(tx, draft, ctx)`
- `insertTransactions(tx, rows, ctx)`
- `insertConversion(tx, input, ctx)`
- `upsertCounterparty(tx, kind, name, ctx)`
- `recordAudit(tx, entry)`

Here `ctx = {userId, ip, requestId, importBatchId?}`.

## Docker

- **`apps/api/Dockerfile`** (build context `webapp/`): `node:22-alpine` + corepack, both pinned. Stages: `pnpm fetch`, then install offline, then `pnpm --filter @hobbystall/api... build`, then `pnpm deploy --prod /out`. The runtime runs as user `node` on port 3000, with a healthcheck that wgets `/api/healthz`.
- **`apps/web/Dockerfile`**: builds the SPA, then runs on `nginxinc/nginx-unprivileged:1.27-alpine` on port 8080. The template sets `API_UPSTREAM`. nginx routes:
  - `/healthz`
  - `/api/` is proxied, with `client_max_body_size 6m`. `X-Forwarded-For` is the visitor's `CF-Connecting-IP` when `X-Edge-Secret` equals `EDGE_SECRET`, else the peer address
  - `/assets/` is cached for 1 year (immutable); a missing file gets `no-store`
  - SPA fallback with `no-cache`
  - CSP `default-src 'self'; img-src 'self' data:; connect-src 'self'; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'`, plus nosniff and `Referrer-Policy`
  - While the TCGplayer thumbnails setting is on, `img-src` of `index.html` also allows `https://tcgplayer-cdn.tcgplayer.com`. An `auth_request` to `GET /api/thumbnails` tells nginx; the host is written in the template, and without an answer it is left out. A single-service API (`STATIC_DIR`) reads the setting itself
- **`docker-compose.yml`**:
  - `db` (postgres:16-alpine, pgdata volume, `pg_isready` healthcheck, not published except under the `dev` profile)
  - `api` (`env_file: ${ENV_FILE:-.env}`, depends on db healthy)
  - `web` (depends on api healthy, `${WEB_PORT:-8080}:8080`)
- **`docker-compose.e2e.yml`** adds `pokewallet-mock` and sets `POKEWALLET_BASE_URL=http://pokewallet-mock:4010`, `COOKIE_SECURE=false`, `APP_ORIGIN=http://localhost:8080`.
- **Startup**: take `pg_advisory_lock(727901)`, run the drizzle migrations, unlock, then serve. The first successful Google sign-in to an empty `users` table creates the admin account inside the sign-in transaction; a Postgres advisory transaction lock ensures only one first user is created across concurrent requests. Afterward, admins invite users through Settings → Users.
- **Seed**: `docker compose run --rm api node dist/seed.js --force`. Compose sets production mode, where the seed refuses to run without `--force`. It does nothing when there are transactions.
- **Optional `STATIC_DIR`**: lets the API serve the SPA, for single-service hosts.

`.env.example` keys:
- `COMPOSE_PROJECT_NAME`, `ENV_FILE`, `IMAGE_TAG` (read by Compose)
- `APP_NAME`, `SOURCE_URL` (built into the web app; the API uses `APP_NAME` for export file names)
- `ENTRY_PAY_DEFAULT_CURRENCY`
- `MARKET_PERCENT_BUY_LIMITS`, `MARKET_PERCENT_SELL_LIMITS`
- `DATABASE_URL`, `POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_DB`
- `APP_ORIGIN`, `COOKIE_SECURE`, `TRUST_PROXY`, `TRUST_PROXY_HOPS`
- `SESSION_TTL_DAYS`, `SESSION_IDLE_DAYS`
- `FIRST_ADMIN_EMAIL`
- `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REDIRECT_URI`
- `SETTINGS_ENCRYPTION_KEY` (32 bytes, base64)
- `POKEWALLET_API_KEY`, `POKEWALLET_BASE_URL`
- `APP_TIMEZONE`, `LOG_LEVEL`, `WEB_PORT`, `API_UPSTREAM`, `EDGE_SECRET`, `HSTS`, `STATIC_DIR`, `DB_PORT`

### Google OAuth

The setup steps are in the [README](../README.md#google-sign-in). Requests ask for `openid email profile`. The callback is `/api/auth/google/callback` on the public origin, or on `http://localhost:3000` with `pnpm dev`. In production `GOOGLE_REDIRECT_URI` must be HTTPS, except on localhost. The client secret stays in the API environment, never in web build variables, browser storage or source control.

On an empty database, the first successful sign-in with a verified Google email creates the initial admin. When `FIRST_ADMIN_EMAIL` is set, only that address can. The email and the Google subject are recorded in the same transaction as the first session. Every later account must be invited by an admin.

## Testing

**Shared** (vitest):
- `legacy-parity.test.ts` loads the sheet's logic from `test/legacy/*.cjs` through `createRequire`. Using fast-check, it checks that `computeInventory` and the trade and price helpers match the legacy code.
- Import parser tests: header on row 3, blank qty becomes 1, `$1,234.50`, `11/7/2026` becomes 2026-11-07, and `Name (Holofoil)` splits into name and variant.

**API integration**:
- Real Postgres, from `TEST_DATABASE_URL` or testcontainers. One database per worker is created from a migrated template, and tables are truncated before each test.
- Requests go through `app.request()`. PokeWallet is a local mock that counts calls.
- Cases: auth (OIDC token validation, state/nonce, invited account linking, session creation/expiry, CSRF, Origin), explicit admin bootstrap, roles × routes, transactions (validation, find-or-create, void/unvoid/amend, audit in the same DB transaction), conversions (D1), inventory (the "Box 2 @250/3" case and fixture parity with the legacy logic through an import), imports, exports, PokeWallet (cache, quota, stale-on-429, key never leaked).

**Web**: vitest, Testing Library and MSW, covering trade-form variant pricing, filter-chip tag focus, the conversion form and the data-table URL state.

**E2E**: Playwright against the compose stack plus the e2e override. Flow: login → search with the mock → Use price → buy 2 @ 10 → inventory shows 2 @ 10.00 → sell 1 @ 15, profit 5.00 → void → convert → export CSV → logout.
