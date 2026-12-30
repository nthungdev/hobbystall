#!/usr/bin/env bash
# Checks that Docker Compose stops when the env file has no project name. Without that stop, Compose would take the
# folder name as the project and start a second installation with an empty database. Starts no containers.
#
# Usage: webapp/scripts/tests/compose-project.sh
set -Eeuo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")/../.."
unset COMPOSE_PROJECT_NAME COMPOSE_ENV_FILES COMPOSE_FILE
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
failures=0
fail() { echo "FAIL $1"; failures=$((failures + 1)); }

grep -v '^COMPOSE_PROJECT_NAME=' .env.example >"$work/missing.env"
{ cat "$work/missing.env"; echo 'COMPOSE_PROJECT_NAME='; } >"$work/empty.env"
{ cat "$work/missing.env"; echo 'COMPOSE_PROJECT_NAME=shop'; } >"$work/set.env"
sed -i.bak "s|^ENV_FILE=.*|ENV_FILE=$work/set.env|" "$work"/*.env

for kind in missing empty; do
  for command in 'config' 'up --dry-run --no-build -d' 'ps' 'down'; do
    # shellcheck disable=SC2086 # the command is several words
    if out="$(docker compose --env-file "$work/$kind.env" $command 2>&1)"; then
      fail "$kind name: 'docker compose $command' ran"
    elif [[ "$out" != *"Set COMPOSE_PROJECT_NAME in the env file"* ]]; then
      fail "$kind name: 'docker compose $command' gives another error: $out"
    else
      echo "ok   $kind name: 'docker compose $command' stops and names the setting"
    fi
  done
done

out="$(docker compose --env-file "$work/set.env" config)"
if grep -qx 'name: shop' <<<"$out" && grep -qx '    name: shop_pgdata' <<<"$out"; then
  echo "ok   the project and the database volume take the name from the env file"
else
  fail "the name from the env file is not used"
fi

((failures == 0)) || exit 1
