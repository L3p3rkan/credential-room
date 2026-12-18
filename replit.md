# CredentialRoom

CredentialRoom tracks employee qualifications, attached PDFs, and expiration status in a private self-hosted web app.

## Run & Operate

- `pnpm --filter @workspace/api-server run dev` — run the API server (port 5000)
- `pnpm --filter @workspace/credential-manager run dev` — run the CredentialRoom Vite frontend
- `pnpm run typecheck` — full typecheck across all packages
- `pnpm run build` — typecheck + build all packages
- `pnpm --filter @workspace/api-spec run codegen` — regenerate API hooks and Zod schemas from the OpenAPI spec
- `pnpm --filter @workspace/db run push` — push DB schema changes (dev only)
- API env: `DATABASE_URL`, `ADMIN_PASSWORD`, `SESSION_SECRET`; optional `UPLOAD_DIR`
- Unraid: see `artifacts/credential-manager/README.md` and `.env.example`; Compose stores database and PDFs in separate persistent volumes

## Stack

- pnpm workspaces, Node.js 24, TypeScript 5.9
- API: Express 5
- DB: PostgreSQL + Drizzle ORM
- Validation: Zod (`zod/v4`), `drizzle-zod`
- API codegen: Orval (from OpenAPI spec)
- Frontend: React, Vite, TanStack Query, generated Orval hooks
- Build: esbuild for the API and Vite for the web frontend

## Where things live

- `artifacts/credential-manager/src/` — login, people register, profile, and PDF credential screens
- `artifacts/credential-manager/docker-compose.yml` — self-hosted web, API, and PostgreSQL services
- `artifacts/api-server/src/routes/credential-manager.ts` — protected credential-management API
- `artifacts/api-server/src/lib/credential-status.ts` — expiration and 70% warning calculations
- `lib/db/src/schema/credential-manager.ts` — people and credential database schema
- `lib/api-spec/openapi.yaml` — API contract used to generate frontend hooks

## Architecture decisions

- The web container serves a static React app and proxies `/api` to the API service.
- People records and credential metadata persist in PostgreSQL. Unraid Compose stores PDFs in the persistent `credential_files` volume; Replit Preview uses temporary local PDF storage.
- PDF text extraction and OCR run in the browser; detected issue dates require administrator confirmation.
- Expiry warnings turn yellow after 70% of the configured validity period; expired credentials turn red.

## Product

- Sign in with one shared administrator password; manage people and their qualifications.
- Attach or replace PDFs, confirm issue dates, set validity in years, and review green/yellow/red status.
- Reorder qualifications per profile; the same order is used in combined PDF exports.
- Edit nearing-expiration and expired email templates; the Unraid SMTP worker sends once at each status stage.
- Open PDFs from each profile and monitor expiring credentials from the overview.

## User preferences

- Use one shared administrator password and support self-hosting in an Unraid Docker container.

## Gotchas

- Keep both `credential_database` and `credential_files` volumes when backing up or moving the Compose stack.
- Replit Preview uploads can disappear after an environment reset; use the Unraid Compose app for durable PDF storage.
- Keep the app behind a private network or trusted HTTPS proxy; do not expose the HTTP port directly to the public internet.
- The scheduled email worker runs in the Unraid Compose stack, not Replit Preview; SMTP credentials stay in deployment environment variables.
- The PDF is uploaded only when the administrator saves; first-time OCR may download the browser OCR resources.

## Pointers

- See the `pnpm-workspace` skill for workspace structure, TypeScript setup, and package details
