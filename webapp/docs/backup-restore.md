# Backup and restore

`scripts/backup-db.sh` makes a full PostgreSQL dump, checks it with `pg_restore --list`, encrypts it with `age` and uploads it to Cloudflare R2 or another S3-compatible store. It keeps the newest 30 daily backups. `scripts/restore-db.sh` first makes a pre-restore backup, of which the newest three are kept, and then replaces the database.

Backups contain the database only. Rebuild the app images from Git. Recover the env files, `SETTINGS_ENCRYPTION_KEY` and the age secret key from your password manager. Keep the storage token and the age secret key out of the app's env file and out of containers.

## Settings

Both scripts read `.backup.env` in the `webapp/` folder, or the file you name with `--config`. [.backup.env.example](../.backup.env.example) lists every setting.

| Setting                                  | Default                  | What it changes                                                                                      |
| ---------------------------------------- | ------------------------ | ---------------------------------------------------------------------------------------------------- |
| `BACKUP_APP_ENV_FILE`                    | `.env`                   | The app's env file, relative to `docker-compose.yml`. Its `COMPOSE_PROJECT_NAME` selects the database. Every config file except `.backup.env` must set it. |
| `BACKUP_NAME_PREFIX`                     | The Compose project name | First part of the backup names.                                                                      |
| `BACKUP_REMOTE_PATH`                     | `postgres`               | Folder in the bucket. Backups go to its `daily/` and `pre-restore/` folders.                         |
| `BACKUP_S3_PROVIDER`, `BACKUP_S3_REGION` | `Cloudflare`, `auto`     | rclone's provider name and the region.                                                               |

**Do not change the prefix or the folder once you have backups.** Restore cannot find backups with another prefix, and pruning leaves them in the bucket.

## One-time setup

1. Create a bucket for the backups. Do not set a lifecycle expiry rule: the script deletes old backups by count, and it deletes nothing when it cannot list the bucket.
2. Create an API token that can read and write objects in that bucket only.
3. On a trusted machine, create the age key pair and store its secret key in your password manager:

   ```sh
   age-keygen -o ~/hobbystall-backup.agekey
   age-keygen -y ~/hobbystall-backup.agekey
   ```

   The second command prints the `age1...` recipient for `.backup.env`. Keep `AGE-SECRET-KEY-...` off the server.
4. On the Compose host, install Docker Compose, `age`, `rclone`, `curl`, and `flock`. Check out the repo under a root-owned path, for example `/opt/hobbystall`. No parent folder may be group- or world-writable, because root runs the scripts from there. Create the app's env file there as described in the [README](../README.md).
5. Create the backup settings and make both files readable by root only:

   ```sh
   sudo cp .backup.env.example .backup.env
   sudo chown root:root .env .backup.env
   sudo chmod 600 .env .backup.env
   sudoedit .backup.env   # bucket, endpoint, token, age recipient and health check URL
   ```

6. Run a first backup by hand and check that it is in the list:

   ```sh
   sudo ./scripts/backup-db.sh
   sudo ./scripts/restore-db.sh --list
   ```

7. Schedule it. Edit `APP_DIR` in the cron file to your `webapp/` folder, then install it:

   ```sh
   sudo install -m 644 scripts/hobbystall-backup.cron /etc/cron.d/hobbystall-backup
   ```

   On a host without `/etc/cron.d`, have its task scheduler run this as root once a day:

   ```sh
   cd /opt/hobbystall/webapp && ./scripts/backup-db.sh --config .backup.env >> /var/log/hobbystall-backup.log 2>&1
   ```

The backup job writes an unencrypted dump to a mode-700 temporary folder for a short time before it encrypts it. Give only trusted operators access to the host, and use encrypted storage.

## A second copy (staging)

Give each installation its own config file, bucket, token and age key pair. For the [second copy](../README.md#second-copy-on-the-same-host-staging) of the README:

```sh
sudo cp .backup.env.example .backup.staging.env
sudo chown root:root .env.staging .backup.staging.env
sudo chmod 600 .env.staging .backup.staging.env
sudoedit .backup.staging.env   # set BACKUP_APP_ENV_FILE=.env.staging and the staging bucket, token and age recipient
sudo ./scripts/backup-db.sh --config .backup.staging.env
```

Each env file must set `COMPOSE_PROJECT_NAME`. The scripts refuse to run without it, because it selects the database.

Pass the same `--config` to every command below. To schedule it, install a second cron file, for example `/etc/cron.d/hobbystall-staging-backup`, with its own `BACKUP_CONFIG` and `BACKUP_LOG`.

## Restore

These commands are for the default `.env`. For another env file, add `--env-file` to the `docker compose` commands and `--config` to the script.

1. List the backups:

   ```sh
   sudo ./scripts/restore-db.sh --list
   ```

2. Stop the app, so that nothing writes while the database is replaced:

   ```sh
   sudo docker compose stop api web
   ```

3. Restore the latest daily backup, or a key from the list:

   ```sh
   sudo ./scripts/restore-db.sh
   sudo ./scripts/restore-db.sh daily/hobbystall-YYYYMMDD-HHMMSS.dump.age
   ```

   The script asks for the age secret key without showing it. Set `BACKUP_AGE_IDENTITY_FILE` to a root-only key file to restore without a prompt.
4. Start the app and check that it is healthy:

   ```sh
   sudo docker compose start api web
   ```

Before it restores a daily backup, the script uploads a pre-restore backup. It then replaces the whole database, including objects that the backup does not have. This is not one transaction: after a failure the database can be missing or incomplete. In that case restore the pre-restore backup from `--list`, for example `sudo ./scripts/restore-db.sh pre-restore/hobbystall-YYYYMMDD-HHMMSS.dump.age`. Restoring from `pre-restore/` makes no further safety backup, so it also works when the database is missing.

The API runs pending migrations when it starts. When you go back past a schema change, also go back to the app version that matches the backup.
