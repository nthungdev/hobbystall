# HobbyStall

A self-hosted web app that keeps the ledger, stock and prices of a trading-card shop.

![Dashboard with inventory value, profit for the month and a weekly chart, filled with demo data](webapp/docs/images/dashboard.png)

- **Ledger.** Record buys and sales. Entries are never deleted: they are voided or amended, and an audit log keeps who did what.
- **Conversions.** Open a booster box into packs, and the cost moves to the packs.
- **Inventory.** Stock, average buy cost, value and profit are computed from the ledger, so there is nothing to refresh.
- **Prices.** Look up TCGplayer market prices through [PokéWallet](https://www.pokewallet.io) with your own API key.
- **Spreadsheets.** Import CSV files with a preview and an undo. Export everything as CSV.
- **People.** Sign-in is with Google. Admins invite users as admin, editor or viewer.

HobbyStall is one shop per installation, and prices are in US dollars.

## Get started

- [Look around without an account](webapp/README.md#look-around-without-an-account): two commands, invented data.
- [Run it with Docker](webapp/README.md#run-it-with-docker): the full app on your computer or a server.
- [Local development](webapp/README.md#local-development)

The [app README](webapp/README.md) also covers deployment settings, backups and imports. It is a TypeScript monorepo with React, Hono and PostgreSQL. [architecture.md](webapp/docs/architecture.md) describes the design.

## License

[AGPL-3.0](LICENSE). You may use, change and share HobbyStall, also in a business. If you change it and let other people use it over a network, you must offer them your source code. The "Source code" link at the bottom of every page is there for that: point `SOURCE_URL` to your version.

The packages in the app keep their own licenses, which are in [third-party-notices.txt](webapp/third-party-notices.txt). A running app serves the same file at `/third-party-notices.txt`.

## Support

One person maintains this project in their spare time. Issues and pull requests are welcome, but an answer may take a while and there is no promise of support. Report security problems as described in [SECURITY.md](SECURITY.md). Make [backups](webapp/docs/backup-restore.md) before you upgrade.

HobbyStall is not affiliated with Nintendo, The Pokémon Company, TCGplayer or PokéWallet.
