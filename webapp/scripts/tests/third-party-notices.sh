#!/usr/bin/env bash
# Checks that third-party-notices.mjs says what to do when the packages are not installed.
#
# Usage: webapp/scripts/tests/third-party-notices.sh
# Needs no network, credentials or installed packages.
set -Eeuo pipefail

SCRIPTS_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
WORK_DIR="$(mktemp -d)"
trap 'rm -rf "$WORK_DIR"' EXIT

mkdir "$WORK_DIR/scripts"
cp "$SCRIPTS_DIR/third-party-notices.mjs" "$WORK_DIR/scripts/"

if output="$(node "$WORK_DIR/scripts/third-party-notices.mjs" --check 2>&1)"; then
  echo "FAIL: the check passed without installed packages" >&2
  exit 1
fi
expected='tailwindcss is not installed in apps/web. Run `pnpm install` first.'
if [[ "$output" != "$expected" ]]; then
  printf 'FAIL: expected "%s", got:\n%s\n' "$expected" "$output" >&2
  exit 1
fi
echo "ok: missing packages give a clear message"
