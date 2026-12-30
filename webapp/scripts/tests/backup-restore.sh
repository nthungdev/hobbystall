#!/usr/bin/env bash
# Runs backup-db.sh and restore-db.sh as root in a throwaway container, with the real age and rclone, a local S3 server
# and a stand-in for `docker` that records its arguments. Needs Docker and network access to install packages.
#
# Usage: webapp/scripts/tests/backup-restore.sh
set -Eeuo pipefail

if [[ "${1:-}" != --inside ]]; then
  scripts="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd -P)"
  exec docker run --rm -v "$scripts:/src:ro" alpine:3.22 sh -c \
    'apk add -q --no-cache bash age rclone curl coreutils util-linux-misc >/dev/null && bash /src/tests/backup-restore.sh --inside'
fi

APP=/opt/hobbystall/webapp
S3=/srv/s3
failures=0
check() {
  local name="$1"
  shift
  if "$@"; then echo "ok   $name"; else echo "FAIL $name"; failures=$((failures + 1)); fi
}
succeeds() { "$@" >/tmp/out 2>&1 || { cat /tmp/out; return 1; }; }
# Expects a failure whose output contains $1.
refuses() {
  local text="$1"
  shift
  if "$@" >/tmp/out 2>&1; then echo "it ran"; return 1; fi
  grep -qF -- "$text" /tmp/out || { cat /tmp/out; return 1; }
}
count() { find "$S3/$1" -type f -name "$2" 2>/dev/null | wc -l; }

mkdir -p "$APP" "$S3"/{main,second,other}
cp -r /src "$APP/scripts"
chmod -R go-w /opt
touch "$APP/docker-compose.yml"

cat >/usr/local/bin/docker <<'SH'
#!/usr/bin/env bash
echo "$*" >>/tmp/docker.log
project="$(sed -E 's/^compose -p ([^ ]+) .*/\1/' <<<"$*")"
case "$*" in
  *pg_dump*) printf 'dump of %s' "$project" ;;
  *"pg_restore --list"*) cat >/dev/null ;;
  *pg_restore*" -") echo 'pg_restore: error: could not open input file "-"' >&2; exit 1 ;; # it reads stdin without a name
  *pg_restore*) cat >"/tmp/restored-$project" ;;
  *" ps "*) cat /tmp/running 2>/dev/null || true ;;
esac
SH
chmod 755 /usr/local/bin/docker

rclone serve s3 --auth-key key,secret --addr 127.0.0.1:9000 "$S3" >/tmp/s3.log 2>&1 &
for _ in $(seq 50); do curl -s -o /dev/null http://127.0.0.1:9000 && break; sleep 0.1; done

age-keygen -o /root/id 2>/dev/null
write_config() { # file bucket extra-lines...
  local file="$1" bucket="$2"
  shift 2
  {
    echo "BACKUP_R2_BUCKET=$bucket"
    echo "BACKUP_R2_ENDPOINT=http://127.0.0.1:9000"
    echo "BACKUP_R2_ACCESS_KEY_ID=key"
    echo "BACKUP_R2_SECRET_ACCESS_KEY=secret"
    echo "BACKUP_AGE_RECIPIENT=$(age-keygen -y /root/id)"
    echo "BACKUP_AGE_IDENTITY_FILE=/root/id"
    printf '%s\n' "$@"
  } >"$file"
  chmod 600 "$file"
}
backup=("$APP/scripts/backup-db.sh")
restore=("$APP/scripts/restore-db.sh")

# An installation whose project has its own name, with no optional backup setting. Every name follows the project.
echo "COMPOSE_PROJECT_NAME=shop" >"$APP/.env"
chmod 600 "$APP/.env"
write_config "$APP/.backup.env" main
check "backs up with only the required settings" succeeds "${backup[@]}"
check "names the file after the project, in the default folder" test "$(count main/postgres/daily 'shop-????????-??????.dump.age')" = 1
check "dumps the project from the env file" grep -q '^compose -p shop .*pg_dump' /tmp/docker.log
check "names the lock after the project" test -e /run/shop-backup.lock

# A second copy with its own config file.
second="$APP/.backup.staging.env"
printf 'COMPOSE_PROJECT_NAME=hobbystall-staging\n' >"$APP/.env.staging"
chmod 600 "$APP/.env.staging"
write_config "$second" second BACKUP_APP_ENV_FILE=.env.staging BACKUP_KEEP_DAILY=2
mkdir -p "$S3/second/postgres/daily"
for day in 01 02 03; do echo old >"$S3/second/postgres/daily/hobbystall-staging-202601$day-030000.dump.age"; done
echo other >"$S3/second/postgres/daily/hobbystall-20260101-030000.dump.age"
check "backs up a second copy" succeeds "${backup[@]}" --config "$second"
check "dumps the second project" grep -q '^compose -p hobbystall-staging .*pg_dump' /tmp/docker.log
check "keeps two of its own backups" test "$(count second/postgres/daily 'hobbystall-staging-*')" = 2
check "leaves files with another prefix alone" test -e "$S3/second/postgres/daily/hobbystall-20260101-030000.dump.age"
check "accepts a config path relative to the current folder" succeeds env -C "$APP" "${backup[@]}" --config .backup.staging.env

# Every storage setting.
write_config /root/other.env other BACKUP_APP_ENV_FILE=.env BACKUP_REMOTE_PATH=shop/db BACKUP_NAME_PREFIX=cards \
  BACKUP_S3_PROVIDER=Other BACKUP_S3_REGION=us-east-1
check "uses the folder, prefix, provider and region settings" succeeds "${backup[@]}" --config /root/other.env
check "stores the backup under those names" test "$(count other/shop/db/daily 'cards-*')" = 1

# Restore.
check "lists only its own backups" test "$("${restore[@]}" --config "$second" --list | grep -vc '^daily/hobbystall-staging-')" = 0
echo container-id >/tmp/running
check "refuses to restore while the app runs" refuses "stop the api and web services" "${restore[@]}" --config "$second"
rm /tmp/running
check "restores the latest backup" succeeds "${restore[@]}" --config "$second"
check "restores into the second project" test "$(cat /tmp/restored-hobbystall-staging)" = "dump of hobbystall-staging"
check "leaves the first project alone" test ! -e /tmp/restored-shop
check "saves a pre-restore backup first" test "$(count second/postgres/pre-restore 'hobbystall-staging-*')" = 1
check "refuses a backup with another prefix" refuses "invalid backup key" \
  "${restore[@]}" --config "$second" daily/hobbystall-20260101-030000.dump.age

# A staging config from before BACKUP_APP_ENV_FILE existed must not select production through .env.
write_config "$APP/.backup.old.env" second
: >/tmp/docker.log
check "refuses another config file that names no env file" refuses "BACKUP_APP_ENV_FILE is not set" "${backup[@]}" --config "$APP/.backup.old.env"
check "touches no database then" test ! -s /tmp/docker.log
for line in 'POSTGRES_USER=shop' '# COMPOSE_PROJECT_NAME=x'; do
  echo "$line" >"$APP/.env"
  check "refuses an env file with only '$line'" refuses "COMPOSE_PROJECT_NAME is not set" "${backup[@]}"
done
for line in 'COMPOSE_PROJECT_NAME=' 'export COMPOSE_PROJECT_NAME=x' 'COMPOSE_PROJECT_NAME = x'; do
  echo "$line" >"$APP/.env"
  check "says that it cannot read '$line'" refuses "cannot read COMPOSE_PROJECT_NAME" "${backup[@]}"
done
check "touches no database without a project name" test ! -s /tmp/docker.log
echo "COMPOSE_PROJECT_NAME=shop" >"$APP/.env"

# Mistakes that could reach the wrong database, or let another user run code as root.
echo "POSTGRES_USER=x" >"$APP/.env.staging"
check "refuses a second env file without a project name" refuses "COMPOSE_PROJECT_NAME is not set" "${restore[@]}" --config "$second"
write_config /root/bad.env other BACKUP_APP_ENV_FILE=.env BACKUP_REMOTE_PATH=../x
check "refuses a folder that leaves the bucket path" refuses "BACKUP_REMOTE_PATH" "${backup[@]}" --config /root/bad.env
chmod 644 "$second"
check "refuses a readable config file" refuses "mode 600" "${backup[@]}" --config "$second"
mkdir -m 777 /root/open
write_config /root/open/x.env main BACKUP_APP_ENV_FILE=.env
check "refuses a config file in a writable folder" refuses "group/world-writable" "${backup[@]}" --config /root/open/x.env
chmod 666 "$APP/scripts/backup-common.sh"
check "refuses a writable shared file" refuses "group/world-writable" "${backup[@]}"

if ((failures > 0)); then
  echo "$failures check(s) failed" >&2
  exit 1
fi
