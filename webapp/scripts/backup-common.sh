# Shared by backup-db.sh and restore-db.sh, which source it as root after checking that only root can change it.
# Each caller defines log() and die() first.
# shellcheck shell=bash disable=SC2034 # the callers use the variables that load_backup_config sets

assert_root_owned_path() {
  local dir="$1" owner mode
  (( EUID == 0 )) || die "run as root"
  while :; do
    [[ -d "$dir" && ! -L "$dir" ]] || die "unsafe path: $dir"
    read -r owner mode < <(stat -c '%u %a' "$dir")
    [[ "$owner" == 0 ]] || die "path must be root-owned: $dir"
    (( (8#$mode & 0022) == 0 )) || die "path must not be group/world-writable: $dir"
    [[ "$dir" == / ]] && break
    dir="$(dirname "$dir")"
  done
}

assert_private_config() {
  local file="$1" owner mode
  [[ -f "$file" && ! -L "$file" ]] || die "$file must be a regular, non-symlink file"
  read -r owner mode < <(stat -c '%u %a' "$file")
  [[ "$owner" == 0 && "$mode" == 600 ]] || die "$file must be root-owned with mode 600"
  assert_root_owned_path "$(dirname "$file")"
}

# The absolute form of $1, read from the directory $2.
absolute_path() {
  local file="$1" dir
  [[ "$file" == /* ]] || file="$2/$file"
  dir="$(cd "$(dirname "$file")" 2>/dev/null && pwd -P)" || die "no such directory: $(dirname "$file")"
  printf '%s/%s\n' "${dir%/}" "$(basename "$file")"
}

env_value() { sed -n "s/^$1=//p" "$2" | tail -n 1 | tr -d '"'"'"'\r'; }

# Reads the config file $1 and sets APP_ENV_FILE, PROJECT, NAME_PREFIX, NAME_PATTERN, LOCK_FILE, REMOTE, COMPOSE and HEALTHCHECK_URL.
load_backup_config() {
  local config="$1" remote_path
  assert_private_config "$config"
  # shellcheck disable=SC1090
  source "$config"
  HEALTHCHECK_URL="${BACKUP_HEALTHCHECK_URL:-}" # so that a mistake found below is reported too

  : "${BACKUP_AGE_RECIPIENT:?BACKUP_AGE_RECIPIENT is required}"
  : "${BACKUP_R2_BUCKET:?BACKUP_R2_BUCKET is required}"
  : "${BACKUP_R2_ENDPOINT:?BACKUP_R2_ENDPOINT is required}"
  : "${BACKUP_R2_ACCESS_KEY_ID:?BACKUP_R2_ACCESS_KEY_ID is required}"
  : "${BACKUP_R2_SECRET_ACCESS_KEY:?BACKUP_R2_SECRET_ACCESS_KEY is required}"

  # Every other config file belongs to another installation, so it must not fall back to the database of the first one.
  [[ -n "${BACKUP_APP_ENV_FILE:-}" || "$config" == "$APP_DIR/.backup.env" ]] || die "BACKUP_APP_ENV_FILE is not set in $config"
  APP_ENV_FILE="$(absolute_path "${BACKUP_APP_ENV_FILE:-.env}" "$APP_DIR")"
  assert_private_config "$APP_ENV_FILE"
  PROJECT="$(env_value COMPOSE_PROJECT_NAME "$APP_ENV_FILE")"
  if [[ -z "$PROJECT" ]]; then
    ! grep -Eq '^[^#]*COMPOSE_PROJECT_NAME' "$APP_ENV_FILE" || \
      die "cannot read COMPOSE_PROJECT_NAME in $APP_ENV_FILE; write it as COMPOSE_PROJECT_NAME=name"
    die "COMPOSE_PROJECT_NAME is not set in $APP_ENV_FILE; add COMPOSE_PROJECT_NAME=name, with the name that docker compose ls -a shows"
  fi
  [[ "$PROJECT" =~ ^[a-z0-9][a-z0-9_-]*$ ]] || die "invalid COMPOSE_PROJECT_NAME in $APP_ENV_FILE: $PROJECT"

  NAME_PREFIX="${BACKUP_NAME_PREFIX:-$PROJECT}"
  [[ "$NAME_PREFIX" =~ ^[A-Za-z0-9][A-Za-z0-9_-]*$ ]] || die "BACKUP_NAME_PREFIX may hold letters, digits, - and _"
  NAME_PATTERN="$NAME_PREFIX-[0-9]{8}-[0-9]{6}\.dump\.age"
  LOCK_FILE="/run/$PROJECT-backup.lock" # one per database

  remote_path="${BACKUP_REMOTE_PATH:-postgres}"
  [[ "$remote_path" =~ ^[A-Za-z0-9_-]+(/[A-Za-z0-9_-]+)*$ ]] || \
    die "BACKUP_REMOTE_PATH must be a folder such as postgres or shop/postgres"
  REMOTE="R2:$BACKUP_R2_BUCKET/$remote_path"

  COMPOSE=(docker compose -p "$PROJECT" --project-directory "$APP_DIR" --env-file "$APP_ENV_FILE" -f "$APP_DIR/docker-compose.yml")
}

rclone_with_config() {
  local -x RCLONE_CONFIG_R2_TYPE=s3
  local -x RCLONE_CONFIG_R2_PROVIDER="${BACKUP_S3_PROVIDER:-Cloudflare}"
  local -x RCLONE_CONFIG_R2_ENDPOINT="$BACKUP_R2_ENDPOINT"
  local -x RCLONE_CONFIG_R2_ACCESS_KEY_ID="$BACKUP_R2_ACCESS_KEY_ID"
  local -x RCLONE_CONFIG_R2_SECRET_ACCESS_KEY="$BACKUP_R2_SECRET_ACCESS_KEY"
  local -x RCLONE_CONFIG_R2_REGION="${BACKUP_S3_REGION:-auto}"
  local -x RCLONE_CONFIG_R2_NO_CHECK_BUCKET=true
  rclone "$@"
}
