#!/usr/bin/env bash
# Replaces one installation's database with a backup made by backup-db.sh.
# Settings: .backup.env in the app dir, or --config FILE. See docs/backup-restore.md.
set -Eeuo pipefail

export PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin

log() { printf '%s [restore] %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$*"; }
die() { log "$*" >&2; exit 1; }

LIST=0
KEY=
CONFIG=
while (($#)); do
  case "$1" in
    --config) [[ $# -ge 2 && -n "$2" ]] || die "--config needs a file"; CONFIG="$2"; shift ;;
    --list) LIST=1 ;;
    --help|-h) printf 'usage: %s [--config FILE] [--list | (daily|pre-restore)/PREFIX-YYYYMMDD-HHMMSS.dump.age]\n' "$0"; exit 0 ;;
    -*) die "unknown option: $1" ;;
    *) [[ -z "$KEY" ]] || die "provide at most one backup key"; KEY="$1" ;;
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

if (( LIST )); then
  rclone_with_config lsf -R --files-only "$REMOTE/" | grep -E "^(daily|pre-restore)/$NAME_PATTERN\$" | sort
  exit 0
fi

if [[ -z "$KEY" ]]; then
  LATEST="$(rclone_with_config lsf --files-only "$REMOTE/daily/" | grep -E "^$NAME_PATTERN\$" | sort | tail -1 || true)"
  [[ -n "$LATEST" ]] || die "no daily backups found"
  KEY="daily/$LATEST"
fi

[[ "$KEY" =~ ^(daily|pre-restore)/$NAME_PATTERN$ ]] || \
  die "invalid backup key; use --list to show valid keys"

RUNNING="$("${COMPOSE[@]}" ps --status running -q api web)"
[[ -z "$RUNNING" ]] || die "stop the api and web services before restoring: ${COMPOSE[*]} stop api web"

exec 9>"$LOCK_FILE"
flock -n 9 || die "another backup or restore is already running"

TMP="$(mktemp -d)"
chmod 700 "$TMP"
KEYFILE=
TEMP_KEYFILE=0
cleanup() {
  if (( TEMP_KEYFILE )); then rm -f "$KEYFILE"; fi
  rm -rf "$TMP"
}
trap cleanup EXIT

if [[ -n "${BACKUP_AGE_IDENTITY_FILE:-}" ]]; then
  KEYFILE="$BACKUP_AGE_IDENTITY_FILE"
  [[ -r "$KEYFILE" ]] || die "BACKUP_AGE_IDENTITY_FILE is not readable"
else
  [[ -t 0 ]] || die "run interactively to enter the age key, or set BACKUP_AGE_IDENTITY_FILE"
  KEYFILE="$(umask 077; mktemp /dev/shm/backup-age.XXXXXX)"
  TEMP_KEYFILE=1
  read -r -s -p '[restore] enter the age secret key (input hidden): ' AGE_SECRET_KEY
  printf '\n' >&2
  printf '%s\n' "$AGE_SECRET_KEY" >"$KEYFILE"
  unset AGE_SECRET_KEY
fi

DERIVED_RECIPIENT="$(age-keygen -y "$KEYFILE" 2>/dev/null)" || die "invalid age identity"
[[ "$DERIVED_RECIPIENT" == "$BACKUP_AGE_RECIPIENT" ]] || die "age identity does not match BACKUP_AGE_RECIPIENT"

if [[ "$KEY" == daily/* ]]; then
  log "creating verified pre-restore safety backup"
  "$SCRIPT_DIR/backup-db.sh" --config "$CONFIG" --pre-restore --lock-held
else
  log "selected a pre-restore snapshot; using it as the recovery point"
fi

log "downloading $KEY"
rclone_with_config copyto "$REMOTE/$KEY" "$TMP/backup.dump.age"

log "verifying encrypted backup and PostgreSQL archive"
age -d -i "$KEYFILE" "$TMP/backup.dump.age" | "${COMPOSE[@]}" exec -T db pg_restore --list >/dev/null

log "replacing the full database of project $PROJECT from the verified archive"
# shellcheck disable=SC2016 # expanded inside the db container
age -d -i "$KEYFILE" "$TMP/backup.dump.age" | \
  "${COMPOSE[@]}" exec -T db sh -c 'pg_restore -U "$POSTGRES_USER" --dbname=postgres --clean --if-exists --create --exit-on-error'

log "restore completed; start the app with: ${COMPOSE[*]} start api web"
