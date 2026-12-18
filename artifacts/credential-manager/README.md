# Credential Manager for Unraid

This app runs as a small Docker Compose stack: a web interface, API, and PostgreSQL database. The database and uploaded PDFs use separate persistent Docker volumes.

## Start it

1. Copy `.env.example` to `.env` in this folder.
2. Replace all three example secrets with unique values. Keep `POSTGRES_PASSWORD` alphanumeric so it works safely in the database URL.
3. In Unraid, install the Docker Compose Manager plugin or run Compose from a terminal.
4. From this folder, run `docker compose up -d --build`.
5. Open `http://YOUR-UNRAID-IP:8080` (or the port set by `WEB_PORT`) and sign in with `ADMIN_PASSWORD`.

The first API startup applies the database schema. PDFs are limited to 25 MB each and stay in the `credential_files` volume. PostgreSQL data stays in `credential_database`. Back up both volumes before changing hosts or removing the stack.

## Expiration email reminders

Add your SMTP server details to `.env` to enable email delivery. `SMTP_HOST`, `SMTP_PORT`, `SMTP_FROM`, and `SMTP_SECURE` identify the mail server and sender. If the server requires authentication, also set `SMTP_USER` and `SMTP_PASSWORD`. The password stays in `.env`; do not enter it in the app. The reminder worker checks once every `EMAIL_REMINDER_INTERVAL_HOURS` (default: 24 hours).

Open **Email reminders** in the app to edit the warning and expired templates. A credential gets one email when it enters the yellow warning stage and one after it expires. Failed sends are retried on the next check; successful sends are recorded to prevent repeats. People without an email address are skipped. Templates support `{{personName}}`, `{{credentialTitle}}`, and `{{expiresOn}}`; the warning template also supports `{{daysRemaining}}`.

Rebuild the Compose stack after updating `.env` or upgrading the app. Replit Preview does not run the self-hosted reminder worker, so it will not send scheduled emails.

On a person's profile, use **Replace PDF** beside the existing document to upload a corrected or newer file. Replacement keeps the credential title, issue date, and validity period unchanged.

Use the up and down controls beside each qualification to set its order. The profile and that person's combined PDF export use the same saved sequence.

From the People register, select profiles and choose **Export PDFs** to download a ZIP containing one combined PDF per person. Each combined PDF includes that person's credential pages in the saved profile order. Combining PDFs may invalidate their digital signatures, but original files remain available in each profile. Every selected person must have at least one credential, and each credential needs an attached, readable PDF; the app reports missing or unsupported files before creating the download. The archive streams directly to the administrator and is not saved as a second server-side file.

In Replit Preview, uploaded PDFs use temporary local storage and can disappear after an environment reset. For durable storage, run the Unraid Compose stack, which keeps PDFs in its persistent `credential_files` volume.

Keep access limited to your private network, or put the app behind a trusted HTTPS reverse proxy. Do not expose the HTTP port directly to the public internet. The admin session expires after 12 hours.

To update, pull the new project files and run `docker compose up -d --build` again. To stop the stack without deleting its data, use `docker compose down`. Do not run `docker compose down -v` unless you intend to delete the database and stored PDFs.
