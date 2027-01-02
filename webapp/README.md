# HobbyStall web app

Setup, deployment and maintenance. The [main README](../README.md) says what the app does. Design: [docs/architecture.md](docs/architecture.md), [docs/ux-spec.md](docs/ux-spec.md).

Run every command below in this folder.

## Look around without an account

This needs only Node 22 with corepack (`corepack enable`). It shows invented data and keeps nothing.

```sh
pnpm install
VITE_API_MOCK=1 pnpm --filter @hobbystall/web dev   # http://localhost:5173
```

## Run it with Docker

You need Docker with Compose v2.24 or later, and a [Google sign-in client](#google-sign-in).

1. Create the env file and two secrets:

   ```sh
   cp .env.example .env
   openssl rand -hex 24      # database password
   openssl rand -base64 32   # SETTINGS_ENCRYPTION_KEY
   ```

2. Edit `.env`:
   - Put the database password in `POSTGRES_PASSWORD` and in `DATABASE_URL`.
   - Set `SETTINGS_ENCRYPTION_KEY`.
   - Set `APP_ORIGIN` to the address you will open. Keep `http://localhost:8080` to try it on your computer. In Safari, also set `COOKIE_SECURE=false` for that.
   - Set the three `GOOGLE_*` values.
   - Set `FIRST_ADMIN_EMAIL` to your Google address.
3. Start it, then open `APP_ORIGIN` and sign in:

   ```sh
   docker compose up -d --build
   ```

4. Optional: add demo data to an empty database. The command does nothing when there are transactions.

   ```sh
   docker compose run --rm api node dist/seed.js --force
   ```

The first account becomes the admin and invites everyone else in **Settings → Users**. **Set `FIRST_ADMIN_EMAIL` before the app is reachable from the internet.** Without it, the first Google account that signs in becomes the admin, whoever that is.

If the page does not open, read `docker compose logs api`. The API stops when a setting is wrong and names the setting.

Price lookups need a PokéWallet API key. Create your own at [pokewallet.io](https://www.pokewallet.io) and save it in **Settings → Integrations**. Everything else works without one.

## Google sign-in

People sign in with Google, so each installation needs its own OAuth client. It is free.

1. In the [Google Cloud Console](https://console.cloud.google.com/), create a project and open **Google Auth Platform**.
2. Fill in **Branding** with your app name and a support email.
3. Under **Audience**, choose **External**. While the app is in testing, add every person who signs in as a test user, or publish it.
4. Under **Clients**, create a client of type **Web application** with the two addresses from this table:

   | Setup                | Authorized JavaScript origin | Authorized redirect URI, also `GOOGLE_REDIRECT_URI` |
   | -------------------- | ---------------------------- | --------------------------------------------------- |
   | Docker on localhost  | `http://localhost:8080`      | `http://localhost:8080/api/auth/google/callback`    |
   | `pnpm dev`           | `http://localhost:5173`      | `http://localhost:3000/api/auth/google/callback`    |
   | On a server          | `https://<your-host>`        | `https://<your-host>/api/auth/google/callback`      |

5. Copy the client ID and secret to `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`.

Google refuses the sign-in when the redirect address differs in any character. Use a separate client for each installation.

## Local development

```sh
pnpm install
cp .env.development.example .env.development                    # add the Google values to sign in
docker compose --env-file .env.development up -d db-dev         # Postgres 16 on 127.0.0.1:5432, with its own volume
pnpm db:seed                                                    # optional demo data
pnpm dev                                                        # API on :3000, web app on http://localhost:5173
```

The API, the migrations and the seed script read `.env.local`, `.env.development` and `.env`, in that order of priority. [.env.example](.env.example) describes every setting.

| Command          | What it runs                                                                  |
| ---------------- | ----------------------------------------------------------------------------- |
| `pnpm typecheck` | `tsc --noEmit` in every package                                               |
| `pnpm test`      | Unit tests (shared, api `test/unit`, web)                                     |
| `pnpm test:int`  | API integration tests; Postgres from `TEST_DATABASE_URL`, else testcontainers |
| `pnpm e2e`       | Playwright against a running stack (see below)                                |
| `pnpm forbidden-words` | Fails when a tracked file holds a word you listed, such as a customer name. Skipped without a list, see `scripts/forbidden-words.mjs` |
| `pnpm notices`   | Rewrites `third-party-notices.txt`; run it after a dependency change          |
| `pnpm db:seed`   | Demo data (refuses `NODE_ENV=production` without `--force`)                   |

### Browser tests

The browser tests run against their own Docker stack on port 8080, with a mock of PokeWallet. Stop anything else on that port first. The first line gives the tests their own project and env file, which keeps them away from your own installation. **Do not leave it out: `down -v` deletes the database of the project it runs in.**

```sh
export COMPOSE_PROJECT_NAME=hobbystall-e2e IMAGE_TAG=e2e ENV_FILE=.env.e2e COMPOSE_ENV_FILES=.env.e2e
sed "s/change-me-to-a-long-random-string/e2e-password/" .env.example > .env.e2e
docker compose -f docker-compose.yml -f docker-compose.e2e.yml up -d --build --wait
pnpm --filter @hobbystall/e2e exec playwright install chromium   # the first time
pnpm e2e
docker compose -f docker-compose.yml -f docker-compose.e2e.yml down -v
```

## Production

The steps are those of [Run it with Docker](#run-it-with-docker), with a public `https://` address in `APP_ORIGIN`.

- Serve it over HTTPS (a reverse proxy or the host's TLS) and keep `COOKIE_SECURE=true`.
- Once HTTPS works, consider [HTTPS only](#https-only-hsts).
- Migrations run on every API start; `/api/readyz` turns 200 when they are done.
- Behind Cloudflare, set `EDGE_SECRET` as described in [Visitor addresses behind Cloudflare](#visitor-addresses-behind-cloudflare).
- Set up [backups](#backup-and-restore).
- Upgrade: `git pull && docker compose up -d --build`.

### HTTPS only (HSTS)

`HSTS` tells browsers to open your address over HTTPS only, even when someone types `http://`. It is off by default. One setting covers the web pages and the API:

```sh
HSTS="max-age=15552000"                      # this address, for 180 days
HSTS="max-age=15552000; includeSubDomains"   # also every subdomain of it
```

- **Use `includeSubDomains` only when every subdomain has HTTPS.** Browsers that used the app cannot open the others any more.
- Browsers keep the rule until the time runs out, counted from their last visit. Emptying the setting stops new and renewed rules only.
- To take a rule back, set `HSTS="max-age=0"` and leave it there. Each browser drops the rule on its next visit over HTTPS. A shorter time or a value without `includeSubDomains` replaces the old rule in the same way.

Run `docker compose up -d` after a change; no build is needed.

### Visitor addresses behind Cloudflare

Requests from a Cloudflare tunnel and from the LAN can both reach nginx with the address of the Docker gateway. nginx uses the visitor's address from `CF-Connecting-IP` only when the request also carries the secret that Cloudflare adds. A LAN client does not know the secret, so it cannot forge an address. Until both steps are done, the audit log and the sessions keep recording the Docker address.

1. Generate a value with `openssl rand -hex 32`, set it as `EDGE_SECRET` in `.env`, and run `docker compose up -d web`.
2. In the Cloudflare dashboard, open the zone, then **Rules → Transform Rules → Modify Request Header**. Create a rule for the app's hostname that uses **Set static** with the header name `X-Edge-Secret` and the same value. "Set" replaces a value that a visitor sends.

To check it, change something in the app and read the newest addresses:

```sh
docker compose exec db sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -c "select at, action, host(ip) from audit_log order by id desc limit 5"'
```

Keep the value private: whoever knows it and can reach the port can choose the recorded address. To replace it, change both places. Until they match, the Docker address is recorded.

### Deployment settings

These settings are in `.env.example`. The other settings are described there too.

| Setting                | Default   | What it changes                                                                                      |
| ---------------------- | --------- | ---------------------------------------------------------------------------------------------------- |
| `APP_NAME`             | `HobbyStall` | The name shown in the app, default web manifest and export file names. A change needs `--build`. Default PNGs still show `H` without `BRANDING_DIR`. |
| `BRANDING_DIR`         | Empty     | Optional directory mounted read-only for custom icons and manifest. See [Custom site icon and branding](#custom-site-icon-and-branding). |
| `SOURCE_URL`           | This repo | The "Source code" link at the bottom of every page. A change needs `--build`.                        |
| `MARKET_PERCENT_BUY_LIMITS`, `MARKET_PERCENT_SELL_LIMITS` | `20,40,60,80` | The [market colors](#market-colors) of users who did not set their own. |
| `COMPOSE_PROJECT_NAME` | Required, `hobbystall` in the example file | Names the containers, the network and the database volume. Docker Compose stops without it. |
| `ENV_FILE`             | `.env`    | The file that the API container reads. Set it to this env file's own path, relative to `docker-compose.yml`. |
| `IMAGE_TAG`            | `latest`  | Tag of the `hobbystall-api` and `hobbystall-web` images.                                                   |

**Do not change `COMPOSE_PROJECT_NAME` on a running installation.** Docker names the database volume after it, so a new name starts the app with an empty database. The old volume stays on the host. If the line is missing from an installation that has run before, add the project name that `docker compose ls -a` shows.

The env file can live outside this checkout, for example in a private repo. Set `ENV_FILE=../private/production.env` in that file and name it in every command:

```sh
docker compose --env-file ../private/production.env up -d --build
```

### Custom site icon and branding

Set `BRANDING_DIR` in your env file to override the site icons, sidebar/login logo, or web manifest without rebuilding the Docker image. Place the directory outside the public checkout (for example `../private/branding/`). Docker Compose mounts it read-only at `/srv/branding`, and the API reads it directly when `STATIC_DIR` is set.

Only these six filenames are served under `/branding/`:

| File                   | Size and notes                                                                     |
| ---------------------- | ---------------------------------------------------------------------------------- |
| `favicon.png`          | 32×32 PNG for browser tabs.                                                        |
| `apple-touch-icon.png` | 180×180 PNG with an **opaque background** (iOS draws transparent pixels as black). |
| `icon-192.png`         | 192×192 PNG for Android and PWA install prompts.                                   |
| `icon-512.png`         | 512×512 PNG for PWA splash screens.                                                |
| `logo.png`             | 128×128 or 192×192 square PNG shown in the sidebar (`32px`) and login card (`40px`). |
| `site.webmanifest`     | Optional override. Without it, a default manifest is generated from `APP_NAME`.    |

- SVG files are rejected by design, and any other filename returns `404`.
- Missing files fall back to the built-in HobbyStall `H` PNGs and generated `site.webmanifest`. If you change `APP_NAME` without setting `BRANDING_DIR`, the default PNG icons still display `H`.
- Icons are public on the login page. Strip EXIF and other metadata from PNGs before deploying.
- Set file mode `0644` and directory mode `0755` so the unprivileged nginx container (UID `101`) can read them.
- Responses send `Cache-Control: no-cache`, `X-Content-Type-Options: nosniff`, and `Content-Security-Policy: default-src 'none'; sandbox`. Run `docker compose up -d web` after changing `BRANDING_DIR`, then hard-refresh if the browser cached the old favicon.

### TCGplayer thumbnails

An admin can turn on **Settings → Integrations → TCGplayer thumbnails**. It is off by default. While it is on, price checker results show product pictures without a click, and they use no PokeWallet requests.

Each person's browser loads the pictures straight from `https://tcgplayer-cdn.tcgplayer.com`, so TCGplayer sees their IP address, their browser and any TCGplayer cookies that the browser sends. The pages send it no referrer. **TCGplayer's terms require written permission to use its material. The person who turns the setting on is responsible for having it.**

A result without a TCGplayer link, or whose picture does not load, shows its PokeWallet image after a click, as with the setting off.

The pages allow that one host only while the setting is on. To do this, nginx asks the API about the setting each time it sends the page, and serves the page without the host if the API does not answer. Pages that are already open follow a change after a reload. The API reads the setting at most every 10 seconds, and answers off if the database takes more than a second. If you run several API processes, the others follow a change within 10 seconds.

### Market colors

The "% of market" column in Transactions is the price per item as a percent of the market price. Four limits split it into five colors:

| Percent of market       | Buys        | Sells       |
| ----------------------- | ----------- | ----------- |
| Up to the first limit   | Green       | Red         |
| Below the second limit  | Light green | Light red   |
| Up to the third limit   | Yellow      | Yellow      |
| Below the fourth limit  | Light red   | Light green |
| Exactly the fourth limit | Red        | Light green |
| Above the fourth limit  | Red         | Green       |

Each user sets their own limits in **Settings → Market colors**, separately for buys and sells. Everyone else gets the limits from the env file, for example `MARKET_PERCENT_BUY_LIMITS=20,40,60,80`, or the built-in ones without that line. Every signed-in user can see these defaults in Settings. The built-in limits are evenly spaced examples, not advice. After a change to the env file, run `docker compose up -d`; no build is needed. The API does not start when a line is not four rising percents from 0 to 1000 with at most one decimal.

## Second copy on the same host (staging)

A second copy uses the same Compose file with its own env file. It has its own containers, network, database volume and images, and shares no data with the first.

```sh
cp .env.example .env.staging
```

In `.env.staging`, change these settings and use new secrets:

```sh
APP_NAME="HobbyStall (Staging)"
COMPOSE_PROJECT_NAME=hobbystall-staging
ENV_FILE=.env.staging
IMAGE_TAG=staging
WEB_PORT=8091
APP_ORIGIN=https://staging.example.com
```

**Check the project name before the first `up`.** With the name of the first copy, the command would replace its containers.

```sh
docker compose --env-file .env.staging config | head -1   # name: hobbystall-staging
docker compose --env-file .env.staging up -d --build
```

Use `docker compose --env-file .env.staging` for `ps`, `logs -f` and every other command. Do not use `down -v` for routine cleanup: it deletes the database volume.

Docker publishes the port on every host interface, so restrict it with the host firewall to the tunnel or reverse proxy in front of it. HobbyStall's built-in sign-in protects the app.

### Optional Cloudflare Worker in front of staging

`cloudflare/staging-proxy.js` forwards a public hostname to a tunnel hostname and adds the `X-Edge-Secret` header, so staging needs no Transform Rule. Deploy it as a Worker, attach the public staging hostname as a custom domain, and set:

- the variable `STAGING_ORIGIN` to the tunnel's URL, for example `https://staging-origin.example.com`
- the secret `EDGE_SECRET` to the `EDGE_SECRET` of `.env.staging`

Keep `APP_ORIGIN` set to the public staging URL.

### Scripted access to staging

Sign-in is Google-only, so scripts cannot sign in. `scripts/staging-bot-session.sh` creates a "Staging bot" admin and prints a session cookie for it. It runs as root from a root-owned checkout. It refuses to run unless `COMPOSE_PROJECT_NAME` ends in `staging` and `APP_ORIGIN` starts with `https://staging.`. The header of the script lists its options.

## Hosting elsewhere

Two images, both built from `webapp/` as the build context. Set `HSTS` on both. The API image listens on `PORT`, 3000 by default, and runs in production mode. Docker Compose always uses these two values and ignores `PORT` and `NODE_ENV` in the env file.

| Image | Dockerfile                               | Port | Needs                                                           |
| ----- | ---------------------------------------- | ---- | --------------------------------------------------------------- |
| api   | `apps/api/Dockerfile` (target `runtime`) | 3000 | `DATABASE_URL` + the `.env.example` keys; health `/api/healthz` |
| web   | `apps/web/Dockerfile`                    | 8080 | `API_UPSTREAM` = the API's internal URL; health `/healthz`      |

Single service: `docker build -f apps/api/Dockerfile --target standalone .` gives an API image that also serves the SPA (`STATIC_DIR=/app/public`). Add `--build-arg APP_NAME=...` and `--build-arg SOURCE_URL=...` to change what it shows. Use it where one container per app is simpler; it sends the same CSP headers.

| Host               | Setup                                                                                                                                                                                                                                                    |
| ------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Any container host | Managed Postgres 16; run api (private) and web (public) with the env above; set `APP_ORIGIN` to the public URL and `TRUST_PROXY=true`.                                                                                                                   |
| Fly.io             | `fly postgres create` (or any managed Postgres); one app per image (`fly launch --dockerfile apps/api/Dockerfile`, then web with `API_UPSTREAM=http://<api-app>.internal:3000`), or one app from the `standalone` target. Secrets via `fly secrets set`. |
| Railway            | Add a Postgres plugin; two services from this repo with root `webapp/` and the Dockerfile paths above; web gets `API_UPSTREAM=http://${{api.RAILWAY_PRIVATE_DOMAIN}}:3000`.                                                                              |
| Render             | Postgres + a private service (api) + a web service (web, `API_UPSTREAM=http://<api-host>:3000`), or one web service from the `standalone` target.                                                                                                        |
| VPS                | Install Docker, clone, then the Compose steps above behind Caddy or nginx for TLS.                                                                                                                                                                       |

## Backup and restore

`scripts/backup-db.sh` and `scripts/restore-db.sh` make and restore encrypted database backups in an S3-compatible store. Setup and settings are in [docs/backup-restore.md](docs/backup-restore.md).

## Importing from a spreadsheet

HobbyStall replaced a Google Sheet, and imports CSV files with that sheet's columns. An admin uploads them in **Settings → Import from sheet**, one file per tab, in this order:

| Tab          | Columns                                                                                                                                    |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------------ |
| Config       | `Where` and `Customer`: the names of your suppliers and customers.                                                                         |
| Product List | By position: A is the category, B the card name, C the card number.                                                                        |
| Sealed List  | By position: A is the category, B the product name.                                                                                        |
| Buy History  | By header: `Date`, `Product Name`, `Category`, `Qty`, `Price / Item`. Optional: `Market Price`, `Total`, `Where`, `Note`.                   |
| Sell History | By header: `Date`, `Customer`, `Product Name`, `Category`, `Quantity`, `Sell Price`. Optional: `Market Price`, `Total`, `Note`.             |
| Conversions  | By header: `Date`, `From Product`, `From Qty`, `To Product`, `To Qty`, `Cost Transferred`. Optional: `Note`.                                |

**Dates must be month/day/year or `YYYY-MM-DD`.** A file with day/month dates imports wrong days without an error when the day is 12 or lower. Change the format in your spreadsheet first, and check the dates in the preview.

1. In Google Sheets, open each tab and use **File → Download → Comma-separated values (.csv)**. It exports the current tab only.
2. Upload the file and pick its tab type.
3. Check the preview (errors, duplicates, new products) and commit.

An admin can undo a committed batch from the import history. The confirmation shows how many ledger rows it removes and how many catalog products it archives: only products that this import created, that no other record or catalog list uses, and that nobody linked or edited since. Locations stay.

- The header row is found automatically. A blank quantity counts as 1, and fractions are rejected.
- `Name (Holofoil)` becomes a name and a variant.
- A Buy or Sell total is always quantity × price, using the price in the file before it is rounded to cents. The preview warns when the file's Total differs. A row with a Total but no price is an error.
- Each Conversions row becomes its own conversion with one target.
- Prices are US dollars.
