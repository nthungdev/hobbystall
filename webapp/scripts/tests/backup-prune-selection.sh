#!/usr/bin/env bash
# Checks the prune selection line ("victims=...") in backup-db.sh.
#
# The line runs under `set -Eeuo pipefail` with an ERR trap. A form such as
# `printf '%s\n' "$files" | head -n "$excess"` can fail with exit 141 when head
# exits before printf finishes writing (SIGPIPE). This check evaluates the real
# line from the script and asserts that it:
#   1. picks the same files as `sed -n "1,${excess}p"` (oldest first), and
#   2. never fails under pipefail, including with a listing larger than a pipe
#      buffer, where a piped form fails on every run.
#
# Usage: webapp/scripts/tests/backup-prune-selection.sh [loops]
# Runs on bash 3.2 (macOS) and bash 4.4+ (Linux). Needs no network or credentials.
set -Eeuo pipefail

SCRIPTS_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
LOOPS="${1:-500}"
TMP_FILES="$(mktemp)"
trap 'rm -f "$TMP_FILES"' EXIT
failures=0

make_files() {
  local prefix="$1" n="$2" i
  for ((i = 1; i <= n; i++)); do
    printf '%s-2026%04d-%06d.dump.age\n' "$prefix" "$i" "$i"
  done
}

# Runs the extracted line in a fresh bash process with the scripts' shell
# options. A fresh process matters: inside a subshell called from an `||` or
# `if !` context, bash 4+ disables `set -e` and the ERR trap, which would hide
# the failure. Prints the selected files, or exits non-zero on failure.
select_victims() {
  local line="$1" files="$2" excess="$3"
  printf '%s' "$files" >"$TMP_FILES"
  # shellcheck disable=SC2016 # expands in the child bash, not here
  "$BASH" -c '
    set -Eeuo pipefail
    trap "exit 99" ERR
    files="$(cat "$1")"
    excess="$2"
    eval "$3"
    printf "%s\n" "$victims"
  ' select-victims "$TMP_FILES" "$excess" "$line"
}

check_script() {
  local script="$1" prefix="$2" line count excess files expected actual i bad=0
  line="$(grep -E '^[[:space:]]*victims=' "$SCRIPTS_DIR/$script" | sed -E 's/^[[:space:]]+//')"
  if [[ -z "$line" ]]; then
    echo "FAIL $script: no victims= line found" >&2
    return 1
  fi

  # Selection matches the expected oldest-first slice.
  for count in 1 2 5 15 40; do
    files="$(make_files "$prefix" "$count")"
    for excess in 1 $((count / 2 + 1)) "$count"; do
      expected="$(sed -n "1,${excess}p" <<<"$files")"
      if ! actual="$(select_victims "$line" "$files" "$excess")" || [[ "$actual" != "$expected" ]]; then
        echo "FAIL $script: wrong selection for count=$count excess=$excess" >&2
        bad=1
      fi
    done
  done

  # A listing bigger than the pipe buffer makes a piped head fail every time.
  files="$(make_files "$prefix" 20000)"
  if ! select_victims "$line" "$files" 1 >/dev/null; then
    echo "FAIL $script: selection failed under pipefail with 20000 files" >&2
    bad=1
  fi

  # Small listings, many runs: the race that made real backup runs fail now and then.
  files="$(make_files "$prefix" 15)"
  local errs=0
  for ((i = 0; i < LOOPS; i++)); do
    select_victims "$line" "$files" 1 >/dev/null || errs=$((errs + 1))
  done
  if ((errs > 0)); then
    echo "FAIL $script: $errs of $LOOPS small runs failed under pipefail" >&2
    bad=1
  fi

  if ((bad == 0)); then
    echo "ok   $script ($LOOPS loops)"
  fi
  return "$bad"
}

check_script backup-db.sh hobbystall || failures=$((failures + 1))

if ((failures > 0)); then
  echo "$failures script(s) failed" >&2
  exit 1
fi
