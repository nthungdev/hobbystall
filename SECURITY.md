# Security

## Report a vulnerability

Please do not open a public issue. Use **Security → Report a vulnerability** on this repository's GitHub page. Only the maintainer sees the report.

Describe what an attacker can do, how to repeat it, and the commit you tested. Replace real data, passwords and keys with invented ones.

One person maintains this project in their spare time, so an answer may take a week or more. There is no bug bounty.

## Supported versions

Fixes go to the `main` branch only. To get them, run `git pull` and rebuild.

## If you run HobbyStall

- Set `FIRST_ADMIN_EMAIL` before the app is reachable from the internet.
- Serve it over HTTPS and keep `COOKIE_SECURE=true`.
- Keep the env files readable by their owner only, and out of git.
- Keep `SETTINGS_ENCRYPTION_KEY` somewhere other than the backups. It encrypts the PokéWallet key in the database.
