# Report A — Implementation

Scope: fix confirmed P0/P1 defects. Keep the existing React/Vite, Node, PostgreSQL 16, Caddy and Docker Compose architecture. Do not redesign the schema. Keep API contracts unless a defect needs a change.

## Defects fixed

| ID | Defect | Change | Main files |
| --- | --- | --- | --- |
| C-04 | Reserved seats were released at the wrong stages or released more than once. | Seats are held only from `INITIAL_ACCEPTED` up to `ADMISSION_APPROVED`. A decline or withdrawal releases a seat only from a holding status. A repeated decline changes nothing. Submission also refuses an expired agency contract. | `server/workflow.js` |
| H-01 | The 100 MB video could not pass the JSON body limit. | Added a raw binary upload route: `POST /api/applications/:id/documents/upload`. The file is the request body and metadata is in the query string. The raw limit is 110 MiB by default (`SYCU_MAX_UPLOAD_BODY`). JSON routes stay at 16 MiB. Oversize requests get a clean JSON 413 response. The applicant UI uses the raw route for documents. | `server/index.js`, `server/api.js`, `src/api.js`, `src/app/ApplicationDetail.jsx` |
| H-08 | Multi-step writes could leave partial state. | Document save runs in one transaction with file cleanup on failure. Notice issue, payment request, payment proof, payment confirm, payment reject, provincial review, arrival and registration run in transactions with row locks and guarded updates. Two reviewers cannot apply the same decision twice. | `server/documents.js`, `server/admissions.js` |
| H-05 | Payments list used an inner join on agencies, so direct student applications were hidden. | Payments list uses `LEFT JOIN agencies`. Null agency names and null agency notifications are handled. | `server/admissions.js` |
| C-03 | The server generated official notices without approved templates. | Automatic generation is disabled. A request without a file returns 409 `official_template_required`. Staff upload the signed PDF or image. The "Generate from template" button is removed. Snapshot marks the notice as `UPLOADED`. | `server/admissions.js`, `src/app/ApplicationDetail.jsx` |
| C-02 | Password recovery did not send a real link and the token input was not usable. | Forgot-password queues an email through the outbox with a link to `${SYCU_PUBLIC_URL}/?resetToken=...`. The link is valid once for 1 hour. The API returns the token only when `SYCU_DEMO !== '0'`. The login page reads `resetToken` from the URL and allows editing the token. Password reset revokes old sessions. | `server/api.js`, `src/app/Login.jsx` |
| H-03 | Contract expiry had no schedule in the separate worker. | The worker runs a maintenance pass on its interval (`SYCU_MAINTENANCE_INTERVAL_MS`, default 1 hour), accepts queued `CONTRACT_SWEEP` jobs, and reaps stale `SENDING` outbox rows and `RUNNING` jobs. It deletes old expired reset tokens. | `server/jobs.js` |
| H-03 | Found during verification: PostgreSQL rejected the stale-row reaper because a `CASE` expression typed a timestamp parameter as text. Found also: the dedicated worker exited because its timer was unref'd. | Added an explicit `::timestamptz` cast for PostgreSQL only. The dedicated worker timer now keeps the process alive and stops on SIGTERM/SIGINT. | `server/jobs.js`, `server/index.js` |
| H-01 / C-02 | Email delivery providers were missing. | Outbox supports `log`, `webhook` and `smtp` (nodemailer, `SMTP_URL`, `SYCU_EMAIL_FROM`). Unknown providers fail clearly. `/api/health` reports the configured provider. | `server/jobs.js`, `server/api.js`, `package.json` |
| C-01 | Demo accounts and login hints could appear in production. | Compose defaults are `SYCU_DEMO=0` and `SYCU_LOGIN_HINTS=0`. The dev-accounts mount was removed from the default API service. The production overlay forces both to 0. The workspace `.env` value was changed to `SYCU_LOGIN_HINTS=0`. | `compose.yaml`, `compose.prod.yaml`, `.env` |
| H-07 | Test tools had no database safety guard and used fixed legacy IDs. | PostgreSQL tests and the test seeder refuse databases whose name does not contain `_test` or `-test`. E2E and tests read `SYCU_DEV_ACCOUNTS_FILE`. Tests use a dynamic open intake and active major. | `server/tests/postgres.test.js`, `scripts/seed-test-instance.js`, `scripts/e2e-admissions.js`, `scripts/dev-accounts.js` |
| H-04 | Backups were hardcoded, had no automation, retention or off-host copy. | Backup and restore scripts take stack name, credentials and key path from environment or `.env`. Backups never overwrite an existing folder. Added `--keep` pruning of old timestamp folders. Added `scripts/run-backup.sh`, systemd service and timer, and off-host copy when `SYCU_BACKUP_OFFSITE` is set. When `SYCU_STORAGE_ROOT` is set (the `agency-lv` overlay), `backup.js` archives that host directory instead of the unused named volume and records `documentsSource` in the manifest. | `scripts/backup.js`, `scripts/restore-check.js`, `scripts/run-backup.sh`, `deploy/systemd/*` |
| H-02 / first use | No clean first-use initializer existed. | Added `scripts/init-instance.js` and the Compose `init` tool service. It refuses a database that contains agencies, applications or students. It seeds approved brochure reference data and base settings, and creates one ADMIN with forced password change. | `scripts/init-instance.js`, `compose.yaml` |
| C-05 | No TLS or production site configuration. | Added production overlay, `Caddyfile.prod` with automatic HTTPS, Caddy timeouts raised to 620s, and `.env.production.example`. The API is not published. The database stays on loopback. | `compose.prod.yaml`, `Caddyfile.prod`, `Caddyfile`, `compose.agency-lv.yaml`, `.env.production.example` |
| CI | No CI existed. | Added GitHub Actions workflow for pushes to `release/production-candidate`: unit tests and frontend build; PostgreSQL service job with migrations, test seed, API start, concurrency/upload tests and admissions E2E; Compose job with image build, clean database initialization, backup and restore verification. | `.github/workflows/ci.yml` |

## Final audit fixes (2026-12-28)

| Defect | Change | Main files |
| --- | --- | --- |
| Production environment example was ignored by Git, so it could not be part of a release commit. | Added `!.env.production.example` exception to `.gitignore`. | `.gitignore` |
| The example did not list the host storage variable used by `compose.agency-lv.yaml`. | Added `SYCU_STORAGE_ROOT=` to `.env.production.example`. | `.env.production.example` |
| `npm run start:worker` called `startWorker` without a keep-alive timer, so a standalone worker could exit. | Passed `keepAlive: true` in `server/worker.js`. The Compose worker already used the equivalent path. | `server/worker.js` |
| Restore check accepted an archive with fewer decryptable documents than the manifest expected. | Added a check that decrypted count reaches `min(manifest.counts.documents, 5)`. | `scripts/restore-check.js` |
| Manual backup and restore commands needed server values without sourcing the full production file. | `backup.js` and `restore-check.js` try `SYCU_ENV_FILE`, `.env.backup`, `.env`, then `.env.production`. `run-backup.sh` loads `.env.backup` when present and has the executable bit. | `scripts/backup.js`, `scripts/restore-check.js`, `scripts/run-backup.sh` |
| After opening a reset link, "Forgot password?" kept the old reset token and showed the token form again. | Cleared the reset state when opening the forgot-password form from the login screen. | `src/app/Login.jsx` |

No schema migration was added by the final audit. Migrations 001–007 are unchanged.

## Other changes

- Added 409 checks at application creation and student profile creation for closed intakes and expired agency contracts.
- Added `seed:init` and `seed:test` npm scripts.
- Extended `npm test` to run workflow, worker and recovery tests.
- No schema migration was added. Migrations 001–007 are unchanged.
- `server/pdf.js` is kept in the tree but notices no longer use it for automatic generation.

## Changes that need external configuration

- C-06 payment account: the default and clean-instance value stays `configured: false`. Payment requests return 409 `payment_account_missing` until an administrator enters the verified account. No bank details were invented.
- C-02 real email delivery: set `SYCU_EMAIL_PROVIDER=smtp` with `SMTP_URL`, or `webhook` with `SYCU_EMAIL_WEBHOOK`. The `log` provider writes only to `var/outbox.log`.
- C-03 official notices: installed approved templates are not in the workspace. Staff upload the signed official file.
- C-05 TLS and external access: configuration is ready, deployment is pending server access and domain.
