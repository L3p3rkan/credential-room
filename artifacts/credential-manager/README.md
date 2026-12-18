# Credential Manager for Unraid

This app runs as a small Docker Compose stack: a web interface, API, and PostgreSQL database. The database and uploaded PDFs use separate persistent Docker volumes.

## Start it

1. Copy `.env.example` to `.env` in this folder.
2. Replace all three example secrets with unique values. Keep `POSTGRES_PASSWORD` alphanumeric so it works safely in the database URL.
3. Set `CREDENTIALROOM_IMAGE_PREFIX` to `ghcr.io/your-github-owner/credentialroom`, using your lowercase GitHub owner. The release workflow publishes `credentialroom-api` and `credentialroom-web` packages under that owner.
4. In Unraid, install the Docker Compose Manager plugin or run Compose from a terminal.
5. From this folder, run `docker compose pull` followed by `docker compose up -d`.
6. Open `http://YOUR-UNRAID-IP:8080` (or the port set by `WEB_PORT`) and sign in with `ADMIN_PASSWORD`.

The first API startup applies the database schema. PDFs are limited to 25 MB each and stay in the `credential_files` volume. PostgreSQL data stays in `credential_database`. Back up both volumes before changing hosts or removing the stack.

## Back up and restore the database and PDFs

The database and PDF files must be backed up and restored as a pair. The database stores each PDF's file path, so restoring only one volume can leave records pointing to missing files (or files without their records).

### Create a backup

Run these commands from this folder on the Unraid host. Set `BACKUP_ROOT` to a location on a different disk; a backup on the failed disk will not help with disk recovery.

```sh
set -e
BACKUP_ROOT="/path/on/another-disk/credential-manager-backups"
BACKUP_DIR="$BACKUP_ROOT/credential-manager-$(date +%Y%m%d-%H%M%S)"
mkdir -p "$BACKUP_DIR"

# Stop writes and PostgreSQL so both archives capture the same consistent state.
docker compose stop api reminder-worker database

# These one-off containers mount the same volumes used by the running services.
docker compose run --rm --no-deps -T --entrypoint tar database \
  -czf - -C /var/lib/postgresql/data . > "$BACKUP_DIR/credential_database.tar.gz"
docker compose run --rm --no-deps -T --entrypoint tar api \
  -czf - -C /data . > "$BACKUP_DIR/credential_files.tar.gz"

# Check that both archives can be read before relying on them.
tar -tzf "$BACKUP_DIR/credential_database.tar.gz" >/dev/null
tar -tzf "$BACKUP_DIR/credential_files.tar.gz" >/dev/null

# Resume the stack after the backup.
docker compose up -d
printf 'Backup saved in %s\n' "$BACKUP_DIR"
```

Keep the two archives together, label them with the same date, and retain more than one known-good backup. Do not move, replace, or overwrite a good backup while recovering. Keep a separate copy of the backup outside the Unraid server.

If a backup or archive check fails, do not use that partial set for recovery. Check the error, then run `docker compose up -d` to bring the stack back up.

### Restore a backup

Restore the two archives from the same backup directory. These steps replace the contents of the current Compose volumes. **Before proceeding, confirm the backup files are the pair you intend to restore and make another backup of any current volume contents you may need. Never use your only good backup as the restore destination.**

```sh
set -e
BACKUP_DIR="/path/to/your/credential-manager-backup"

# Validate both source archives before stopping or changing the stack.
test -s "$BACKUP_DIR/credential_database.tar.gz"
test -s "$BACKUP_DIR/credential_files.tar.gz"
tar -tzf "$BACKUP_DIR/credential_database.tar.gz" >/dev/null
tar -tzf "$BACKUP_DIR/credential_files.tar.gz" >/dev/null

# Stop all services. `down` does not remove the named volumes.
docker compose down

# Clear each destination volume before extracting, to avoid mixing old and
# restored files. The source archives above remain untouched.
docker compose run --rm --no-deps -T --entrypoint sh database -c \
  'find /var/lib/postgresql/data -mindepth 1 -maxdepth 1 -exec rm -rf -- {} +'
docker compose run --rm --no-deps -T --entrypoint tar database \
  -xzpf - -C /var/lib/postgresql/data < "$BACKUP_DIR/credential_database.tar.gz"

docker compose run --rm --no-deps -T --entrypoint sh api -c \
  'find /data -mindepth 1 -maxdepth 1 -exec rm -rf -- {} +'
docker compose run --rm --no-deps -T --entrypoint tar api \
  -xzpf - -C /data < "$BACKUP_DIR/credential_files.tar.gz"

# Use the same PostgreSQL major version as the backup (this stack uses 16).
docker compose up -d
```

Do not run `docker compose down -v`: it deletes the named volumes. If a restore command fails, leave the source archives untouched and do not repeat the volume-clearing step until you have checked the failure and the destination.

### Verify restored PDF links

Wait for the API to become healthy, then run these checks from this folder. The SQL result reports how many records have a stored PDF path and how many have no path. The second command checks that every non-empty stored path points to an existing file in the restored PDF volume; it exits with an error and prints the missing path if any file is absent.

```sh
docker compose exec -T database psql -U credentials -d credentials -c \
  "SELECT COUNT(*) AS credential_records,
          COUNT(file_path) AS records_with_pdf_path,
          COUNT(*) FILTER (WHERE file_path IS NULL) AS records_without_pdf_path
   FROM credential_records;"

set -o pipefail
docker compose exec -T database psql -U credentials -d credentials -Atc \
  "SELECT file_path FROM credential_records WHERE file_path IS NOT NULL ORDER BY id" |
while IFS= read -r file_path; do
  if ! docker compose exec -T api test -f "$file_path"; then
    echo "Missing PDF for database path: $file_path" >&2
    exit 1
  fi
done
```

If the check reports a missing PDF, stop and restore both volumes again from the same untouched backup pair. After the path check succeeds, sign in and open a few credentials to confirm their PDFs render in the app.

The GitHub Actions release workflow publishes versioned images when a `v*` tag is pushed (for example, `v1.2.3`). It also updates the `latest` tag. Make the two GitHub Container Registry packages public if your Unraid server will pull without authenticating; otherwise, sign in to GHCR on Unraid before pulling.

## Update to a release

Set `CREDENTIALROOM_VERSION` in `.env` to the release tag, such as `v1.2.3`, then run:

```sh
docker compose pull
docker compose up -d
```

To follow the newest release instead, set `CREDENTIALROOM_VERSION=latest`. These commands replace the app containers but keep the named `credential_database` and `credential_files` volumes. The API applies any required schema updates on startup. Back up both volumes before upgrading. `docker compose down` also keeps them; do not run `docker compose down -v` unless you intend to delete the database and stored PDFs.

## Expiration email reminders

Add your SMTP server details to `.env` to enable email delivery. `SMTP_HOST`, `SMTP_PORT`, `SMTP_FROM`, and `SMTP_SECURE` identify the mail server and sender. If the server requires authentication, also set `SMTP_USER` and `SMTP_PASSWORD`. The password stays in `.env`; do not enter it in the app. The reminder worker checks once every `EMAIL_REMINDER_INTERVAL_HOURS` (default: 24 hours).

Open **Email reminders** in the app to edit the warning and expired templates. A credential gets one email when it enters the yellow warning stage and one after it expires. Failed sends are retried on the next check; successful sends are recorded to prevent repeats. People without an email address are skipped. Templates support `{{personName}}`, `{{credentialTitle}}`, and `{{expiresOn}}`; the warning template also supports `{{daysRemaining}}`.

Recreate the Compose stack after updating `.env` with `docker compose up -d`. Replit Preview does not run the self-hosted reminder worker, so it will not send scheduled emails.

On a person's profile, use **Replace PDF** beside the existing document to upload a corrected or newer file. Replacement keeps the credential title, issue date, and validity period unchanged.

Use the up and down controls beside each qualification to set its order. The profile and that person's combined PDF export use the same saved sequence.

From the People register, select profiles and choose **Export PDFs** to download a ZIP containing one combined PDF per person. Each combined PDF includes that person's credential pages in the saved profile order. Combining PDFs may invalidate their digital signatures, but original files remain available in each profile. Every selected person must have at least one credential, and each credential needs an attached, readable PDF; the app reports missing or unsupported files before creating the download. The archive streams directly to the administrator and is not saved as a second server-side file.

In Replit Preview, uploaded PDFs use temporary local storage and can disappear after an environment reset. For durable storage, run the Unraid Compose stack, which keeps PDFs in its persistent `credential_files` volume.

Keep access limited to your private network, or put the app behind a trusted HTTPS reverse proxy. Do not expose the HTTP port directly to the public internet. The admin session expires after 12 hours.

To stop the stack without deleting its data, use `docker compose down`.
