#!/usr/bin/env bash
# Dumps one installation's database, encrypts it and uploads it to S3-compatible storage, then deletes old backups.
# Settings: .backup.env in the app dir, or --config FILE. See docs/backup-restore.md.
set -Eeuo pipefail

export PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin

log() { printf '%s [backup] %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$*"; }
HEALTHCHECK_URL="${BACKUP_HEALTHCHECK_URL:-}"
FAILURE_PINGED=0
ping_healthcheck() {
  [[ -n "$HEALTHCHECK_URL" ]] || return 0
  curl -fsS -m 10 --retry 3 --proto '=https' --proto-redir '=https' -o /dev/null -K - \
    <<<"url = \"${HEALTHCHECK_URL%/}$1\"" || log "WARN: health-check ping failed"
}
die() {
  log "$*" >&2
  if (( ! FAILURE_PINGED )); then
    FAILURE_PINGED=1
    ping_healthcheck /fail
  fi
  exit 1
}
on_error() { die "FAILED (line $1)"; }

MODE=daily
LOCK_HELD=0
CONFIG=
while (($#)); do
  case "$1" in
    --config) [[ $# -ge 2 && -n "$2" ]] || die "--config needs a file"; CONFIG="$2"; shift ;;
    --pre-restore) MODE=pre-restore ;;
    --lock-held) LOCK_HELD=1 ;;
    *) die "usage: $0 [--config FILE] [--pre-restore] [--lock-held]" ;;
  esac
  shift
done

# Root runs this script and the file it sources, so only root may be able to change them.
SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd -P)"
APP_DIR="$(dirname "$SCRIPT_DIR")"
for file in "$(realpath "$0")" "$SCRIPT_DIR/backup-common.sh"; do
  [[ -f "$file" && ! -L "$file" ]] || die "$file must be a regular, non-symlink file"
  read -r owner mode < <(stat -c '%u %a' "$file")
  [[ "$owner" == 0 ]] || die "$file must be root-owned"
  (( (8#$mode & 0022) == 0 )) || die "$file must not be group/world-writable"
done
# shellcheck source=backup-common.sh
source "$SCRIPT_DIR/backup-common.sh"
assert_root_owned_path "$SCRIPT_DIR"
assert_root_owned_path "$(dirname "$(realpath "$0")")"
CONFIG="$(absolute_path "${CONFIG:-$APP_DIR/.backup.env}" "$PWD")"
cd "$APP_DIR"
load_backup_config "$CONFIG"

trap 'on_error $LINENO' ERR

KEEP_DAILY="${BACKUP_KEEP_DAILY:-30}"
KEEP_PRE_RESTORE="${BACKUP_KEEP_PRE_RESTORE:-3}"
for count in "$KEEP_DAILY" "$KEEP_PRE_RESTORE"; do
  [[ "$count" =~ ^[1-9][0-9]*$ ]] || die "retention counts must be positive integers"
done

if (( ! LOCK_HELD )); then
  exec 9>"$LOCK_FILE"
  flock -n 9 || die "another backup or restore is already running"
elif [[ "$(readlink /proc/$$/fd/9 2>/dev/null || true)" != "$LOCK_FILE" ]]; then
  die "--lock-held is reserved for the restore script"
fi

TMP="$(mktemp -d)"
chmod 700 "$TMP"
cleanup() { rm -rf "$TMP"; }
trap cleanup EXIT

STAMP="$(date -u +%Y%m%d-%H%M%S)"
NAME="$NAME_PREFIX-$STAMP.dump.age"
ARCHIVE="$TMP/$NAME_PREFIX-$STAMP.dump"
ENCRYPTED="$TMP/$NAME"

log "creating custom-format PostgreSQL dump of project $PROJECT"
# shellcheck disable=SC2016 # expanded inside the db container
"${COMPOSE[@]}" exec -T db sh -c 'pg_dump -U "$POSTGRES_USER" -Fc -C "$POSTGRES_DB"' >"$ARCHIVE"
[[ -s "$ARCHIVE" ]] || die "dump is empty"

log "verifying PostgreSQL archive"
"${COMPOSE[@]}" exec -T db pg_restore --list <"$ARCHIVE" >/dev/null

log "encrypting dump"
age -r "$BACKUP_AGE_RECIPIENT" -o "$ENCRYPTED" "$ARCHIVE"
[[ -s "$ENCRYPTED" ]] || die "encrypted dump is empty"
rm -f "$ARCHIVE"

if [[ "$MODE" == daily ]]; then
  PREFIX=daily
  KEEP="$KEEP_DAILY"
else
  PREFIX=pre-restore
  KEEP="$KEEP_PRE_RESTORE"
fi

log "uploading $NAME to $PREFIX/"
rclone_with_config copyto "$ENCRYPTED" "$REMOTE/$PREFIX/$NAME"

prune() {
  local prefix="$1" keep="$2" listing files count excess victims file rc=0
  if ! listing="$(rclone_with_config lsf --files-only "$REMOTE/$prefix/")"; then
    log "cannot list $prefix; retaining all backups" >&2
    return 1
  fi
  files="$(printf '%s\n' "$listing" | grep -E "^$NAME_PATTERN\$" | sort || true)"
  [[ -n "$files" ]] || return 0
  count="$(printf '%s\n' "$files" | wc -l | tr -d ' ')"
  excess=$((count - keep))
  (( excess > 0 )) || return 0
  victims="$(head -n "$excess" <<<"$files")"
  log "$prefix/: pruning $excess old backup(s); keeping $keep"
  while IFS= read -r file; do
    [[ -n "$file" ]] || continue
    rclone_with_config deletefile "$REMOTE/$prefix/$file" || rc=1
  done <<<"$victims"
  return "$rc"
}

prune "$PREFIX" "$KEEP"
log "completed $PREFIX backup $NAME"
ping_healthcheck ""
