#!/usr/bin/env bash
# Checks forbidden-words.mjs in a throwaway Git repo.
#
# Usage: webapp/scripts/tests/forbidden-words.sh
set -Eeuo pipefail

script="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)/forbidden-words.mjs"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
unset FORBIDDEN_WORDS "${!GIT_@}"
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_SYSTEM=/dev/null
failures=0

# Runs the check and compares its exit code and one line of its output.
expect() {
  local name="$1" code="$2" text="$3" out rc=0
  shift 3
  out="$("$@" node "$script" 2>&1)" || rc=$?
  if [[ "$rc" == "$code" && "$out" == *"$text"* && ! "$out" =~ [Bb][Aa][Nn][Aa][Nn][Aa] ]]; then
    echo "ok   $name"
  else
    echo "FAIL $name (exit $rc): $out"
    failures=$((failures + 1))
  fi
}

git -C "$work" init -q
cd "$work"
mkdir sub
echo "nothing here" >sub/a.txt
git add .

expect "skips without words" 0 "skipped: no forbidden words are set" env
expect "treats a blank variable as none" 0 "skipped" env FORBIDDEN_WORDS=" , "
expect "passes a clean tree" 0 "ok: 1 files" env FORBIDDEN_WORDS=banana

printf 'one\nx_BaNaNas_y\n' >sub/a.txt
expect "finds a word in any case inside a longer one, without showing it" 1 "sub/a.txt:2" env FORBIDDEN_WORDS="kiwi, Banana"
# Bytes that are not valid UTF-8 do not hide a word: ASCII and complete UTF-8 characters are decoded as they are.
printf '\x89PNG\x00\xff\xc3Banana\xe2\x82\x00' >sub/a.txt
expect "finds a word between the bytes of a binary file" 1 "sub/a.txt:1" env FORBIDDEN_WORDS=banana
printf '\xffcaf\xc3\xa9\xff' >sub/a.txt
expect "finds a word with an accent in a binary file" 1 "sub/a.txt:1" env FORBIDDEN_WORDS=CAFÉ
printf '\x89PNG\x00\xff\xc3Banan\xe2\x82a\x00' >sub/a.txt
expect "does not join letters across other bytes" 0 "ok: 1 files" env FORBIDDEN_WORDS=banana
printf 'one\nx_BaNaNas_y\n' >sub/a.txt
expect "finds it from a subfolder" 1 "sub/a.txt:2" env -C sub FORBIDDEN_WORDS=banana
expect "finds it inside a Git hook" 1 "sub/a.txt:2" env -C sub GIT_DIR="$work/.git" FORBIDDEN_WORDS=banana
git config --add check.forbiddenWord kiwi
git config --add check.forbiddenWord banana
expect "reads the words from the Git config" 1 "sub/a.txt:2" env
git config --unset-all check.forbiddenWord

echo clean >sub/a.txt
mkdir my-bananas
echo clean >my-bananas/b.txt
expect "ignores files that are not tracked" 0 "ok: 1 files" env FORBIDDEN_WORDS=banana
git add .
expect "finds it in a folder name, without showing it" 1 "my-***s/b.txt: in the path" env FORBIDDEN_WORDS=banana

((failures == 0)) || exit 1
