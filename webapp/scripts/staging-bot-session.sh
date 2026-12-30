#!/usr/bin/env bash
# Mints a session cookie for the "staging-bot" admin on STAGING so agents can call the staging API.
# Prints `hobbystall_sid=<token>` on stdout (nothing else goes to stdout); the database only stores its sha256.
# Refuses an env file whose COMPOSE_PROJECT_NAME does not end in "staging" or whose APP_ORIGIN is not https://staging.*
#
# Usage (as root, from a root-owned checkout): staging-bot-session.sh [--app-dir DIR] [--env-file FILE] [--ttl-days N | --revoke | --disable]
#   --env-file defaults to .env.staging in the app dir.
#   --revoke   deletes all bot sessions; minting still works.
#   --disable  also disables the user. Only an admin turns it back on, in Settings > Users > Reactivate.
# Save stdout to a private file (umask 077). The cookie gives admin access, so treat it like a password.
set -Eeuo pipefail

export PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin

COOKIE_NAME=hobbystall_sid # SESSION_COOKIE in packages/shared/src/schemas/common.ts

log() { printf '%s [staging-bot] %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$*" >&2; }
die() { log "$*"; exit 1; }
usage() { die "usage: $0 [--app-dir DIR] [--env-file FILE] [--ttl-days N | --revoke | --disable]"; }

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd -P)"
APP_DIR="$(cd "$SCRIPT_DIR/.." && pwd -P)"
ENV_FILE=
ACTION=mint
TTL_DAYS=
while (($#)); do
  case "$1" in
    --app-dir) [[ $# -ge 2 ]] || usage; APP_DIR="$(cd "$2" && pwd -P)"; shift ;;
    --env-file) [[ $# -ge 2 ]] || usage; ENV_FILE="$(cd "$(dirname "$2")" && pwd -P)/$(basename "$2")"; shift ;;
    --ttl-days) [[ $# -ge 2 ]] || usage; TTL_DAYS="$2"; shift ;;
    --revoke) ACTION=revoke ;;
    --disable) ACTION=disable ;;
    *) usage ;;
  esac
  shift
done

(( EUID == 0 )) || die "run as root (docker needs it), e.g. sudo $0"

# --- root-owned guard (same rule as the backup scripts) ----------------------------------------
# Root runs this script, so it, its SQL and every directory above it and the app dir must be root-owned and
# not group/world-writable, with no Synology ACL entry granting write (checked when synoacltool exists).
SYNOACLTOOL="${SYNOACLTOOL:-/usr/syno/bin/synoacltool}"
acl_writable() {
  [[ -x "$SYNOACLTOOL" ]] || return 1
  local acl rc=0
  # Capture first: piping into grep -q could SIGPIPE synoacltool and, under pipefail, read as "no write ACE".
  acl="$("$SYNOACLTOOL" -get "$1" 2>&1)" || rc=$?
  if (( rc != 0 )); then
    # Exit 255 with "It's Linux mode" means the path has no Synology ACL; only its POSIX mode (checked separately) applies.
    [[ $rc == 255 && "$acl" == *"It's Linux mode"* ]] && return 1
    die "cannot read the ACL of $1 ($SYNOACLTOOL exited $rc); refusing"
  fi
  grep -Eq '^[[:space:]]*\[[0-9]+\] [^:]*:[^:]*:allow:.w' <<<"$acl"
}
assert_root_owned() {
  local path="$1" owner mode
  [[ -e "$path" && ! -L "$path" ]] || die "unsafe path (missing or symlink): $path"
  read -r owner mode < <(stat -c '%u %a' "$path")
  [[ "$owner" == 0 ]] || die "$path must be root-owned; run a root-owned copy"
  (( (8#$mode & 0022) == 0 )) || die "$path must not be group/world-writable"
  ! acl_writable "$path" || die "$path has an ACL entry granting write; run a root-owned copy without ACLs"
}
assert_root_owned_path() {
  local dir="$1"
  while :; do
    [[ -d "$dir" ]] || die "not a directory: $dir"
    assert_root_owned "$dir"
    [[ "$dir" == / ]] && break
    dir="$(dirname "$dir")"
  done
}
# --- end root-owned guard ----------------------------------------------------------------------

assert_root_owned "$(realpath "$0")"
assert_root_owned_path "$SCRIPT_DIR"
for sql_file in "$SCRIPT_DIR"/sql/staging-bot-*.sql; do assert_root_owned "$sql_file"; done
assert_root_owned_path "$APP_DIR"
cd "$APP_DIR"

# --- Staging-only guards -------------------------------------------------------------------------
ENV_FILE="${ENV_FILE:-$APP_DIR/.env.staging}"
[[ -f "$ENV_FILE" && ! -L "$ENV_FILE" ]] || die "$ENV_FILE must be a regular, non-symlink file; pass --env-file"
assert_root_owned "$ENV_FILE"
assert_root_owned_path "$(dirname "$ENV_FILE")"
# --- staging check -------------------------------------------------------------------------------
env_value() { sed -n "s/^$1=//p" "$ENV_FILE" | tail -n 1 | tr -d '"'"'"'\r'; }
assert_staging() {
  local origin
  PROJECT="$(env_value COMPOSE_PROJECT_NAME)"
  [[ "$PROJECT" =~ ^([a-z0-9][a-z0-9_-]*[_-])?staging$ ]] || \
    die "COMPOSE_PROJECT_NAME in $ENV_FILE is '$PROJECT', which does not end in 'staging'; refusing"
  origin="$(env_value APP_ORIGIN)"
  [[ "$origin" =~ ^https://staging\. ]] || die "APP_ORIGIN in $ENV_FILE is '$origin', not a staging origin; refusing"
}
# --- end staging check ---------------------------------------------------------------------------
assert_staging

COMPOSE=(docker compose -p "$PROJECT" --project-directory "$APP_DIR" --env-file "$ENV_FILE" -f "$APP_DIR/docker-compose.yml")
DB_CONTAINER="$("${COMPOSE[@]}" ps -q db)"
[[ -n "$DB_CONTAINER" ]] || die "the $PROJECT db container is not running"
LABEL="$(docker inspect -f '{{ index .Config.Labels "com.docker.compose.project" }}' "$DB_CONTAINER")"
[[ "$LABEL" == "$PROJECT" ]] || die "db container belongs to compose project '$LABEL', not $PROJECT; refusing"

run_sql() {
  # shellcheck disable=SC2016 # expanded inside the db container
  "${COMPOSE[@]}" exec -T db sh -c 'psql -X -q -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB"' >/dev/null
}

case "$ACTION" in
  revoke)
    run_sql <"$SCRIPT_DIR/sql/staging-bot-revoke.sql"
    log "revoked all staging-bot sessions"
    exit 0 ;;
  disable)
    run_sql <"$SCRIPT_DIR/sql/staging-bot-disable.sql"
    log "disabled staging-bot and deleted its sessions; it stays disabled until the owner reactivates it by hand"
    exit 0 ;;
esac

TTL_DAYS="${TTL_DAYS:-$(env_value SESSION_TTL_DAYS)}"
TTL_DAYS="${TTL_DAYS:-30}"
[[ "$TTL_DAYS" =~ ^[0-9]{1,3}$ ]] || die "--ttl-days must be 1-365"
TTL_DAYS=$((10#$TTL_DAYS))
if (( TTL_DAYS < 1 || TTL_DAYS > 365 )); then die "--ttl-days must be 1-365"; fi
IDLE_DAYS="$(env_value SESSION_IDLE_DAYS)"

# Same shape as randomToken(): 32 random bytes, base64url without padding (43 chars).
TOKEN="$(head -c 32 /dev/urandom | base64 | tr '+/' '-_' | tr -d '=\n')"
[[ "$TOKEN" =~ ^[A-Za-z0-9_-]{43}$ ]] || die "token generation failed"
HASH="$(printf '%s' "$TOKEN" | sha256sum | cut -d ' ' -f 1)"
[[ "$HASH" =~ ^[0-9a-f]{64}$ ]] || die "hashing failed"

# Only the hash reaches psql, through stdin; the token never appears in process arguments or the database.
if ! {
  printf '\\set session_hash %s\n\\set ttl_days %d\n' "$HASH" "$TTL_DAYS"
  cat "$SCRIPT_DIR/sql/staging-bot-mint.sql"
} | run_sql; then
  die "no session minted. If staging-bot is disabled, an admin must reactivate it first, in Settings > Users"
fi

log "minted a staging-bot session: expires in $TTL_DAYS days, or after ${IDLE_DAYS:-7} idle days"
printf '%s=%s\n' "$COOKIE_NAME" "$TOKEN"
