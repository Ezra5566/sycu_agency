# 1. Project Structure

Assessment date: 2026-12-28. Project: `SYCUAGENT` (SYCU Agency Admissions System, v2.1.0).
This file describes the code as it exists on disk. It does not rely on the README.

## 1.1 Directory layout (excluding `node_modules`, `.git`, `var/documents/*`, `backups`)

```
SYCUAGENT/
  compose.yaml              Docker stack: db, migrate (tools profile), api, worker, web
  compose.loadtest.yaml     Overlay: API on 127.0.0.1:5290, rate limit off
  Dockerfile.api            Node 22-bookworm-slim, production deps only, non-root `node`
  Dockerfile.web            Vite build stage -> caddy:2.9-alpine runtime
  Caddyfile                 Static SPA from /srv, /api/* reverse_proxy api:5190
  .env                      Local stack flags and database password (not committed)
  .env.example              Template
  .dockerignore, .gitignore
  index.html, vite.config.js
  package.json              Scripts, deps: pg, react, react-dom; dev: vite, @vitejs/plugin-react, playwright-core
  package-lock.json
  README.md, PRODUCT.md, DESIGN.md
  server/
    index.js                HTTP server, JSON body limit, rate limit, security headers, startup wait, shutdown
    api.js                  All non-admissions routes, auth middleware, /meta, /health (1917 lines)
    admissions.js           Payments, notices, JW202, provincial review, arrival, registration, templates (619 lines)
    workflow.js             Status machine, eligibility, country quota reservation, documents rules, transitions (584 lines)
    sql.js                  Driver layer: SQLite (node:sqlite) or PostgreSQL (pg pool), ? -> $n rewrite, tx
    store.js                Settings cache, counters, audit hash chain, notifications, outbox
    auth.js                 Sessions, login throttle, TOTP helpers
    passwords.js            scrypt hash/verify, password rules
    documents.js            MIME sniff, ClamAV client, AES-256-GCM encrypt/decrypt, storage
    pdf.js                  Dependency-free PDF writer + official notice builders (540 lines)
    bulk.js                 CSV / XLSX parser, header mapping, sample template (339 lines)
    student-number.js       Student number policy and assignment
    brochure.js             Spring 2027 intake/majors/requirements/fees/policy seed values
    catalogue.js            Legacy 30-programme catalogue used only by SQLite seeding
    demo.js                 Demo account constants and opt-in login hints
    db.js                   SQLite legacy bootstrap, migrations v1-v7, demo seed (956 lines)
    schema-v4.js            SQLite v4 schema text
    paths.js                ROOT, VAR_DIR, DOCUMENT_DIR, DB_FILE
    worker.js               Standalone worker entry (36 lines)
    jobs.js                 Outbox delivery, maintenance sweep, job runner (185 lines)
    tests/workflow.test.js  4 API tests on a temp SQLite stack
    tests/postgres.test.js  5 concurrency tests against a live stack (writes to it)
  migrations/               001_init.sql ... 007_student_request_dob.sql (PostgreSQL only)
  scripts/                  migrate, migrate-sqlite-to-pg, snapshot, backup, restore-check,
                            verify-access, e2e-dev, e2e-admissions, load-test, seed-brochure,
                            dev-accounts, ui-e2e.mjs, ui-stability.mjs
  src/
    main.jsx                React root + LocaleProvider + PortalProvider
    App.jsx                 Shell, role navigation, notifications, account menu, MFA, password modals
    portal.jsx              Hash router, session state, notifications polling, theme
    api.js                  fetch wrapper, Bearer token in localStorage, download/preview helpers
    i18n.jsx                Locale provider, zh pattern translation, RTL support
    data.js                 Format helpers, status presentation maps
    locales/zh.js           ~1188 keys (en is the source text itself)
    locales/{fr,ar,ru}.js   150 keys each, English fallback
    app/*.jsx               18 pages: Login, StudentApply, Overview, Applications, ApplicationDetail,
                            NewApplication, BulkApply, StudentRequests, StudentHome, StudentRules,
                            Agencies, AgencyDetail, Users, Capacity, Policy, Settings, Exports, Audit,
                            Guide, Account
    ui.jsx, components.jsx  Shared UI primitives
    styles.css, app.css, institutional.css
  public/                   Logos, fonts, theme.js
  docs/                     Phase reports, ARCHITECTURE.md, screenshots
  var/                      Runtime data (gitignored): documents, official-templates, dev-accounts.json,
                            outbox.log, SQLite db, result JSONs, template previews
  secrets/storage.key       Document encryption key (gitignored, mounted as Docker secret)
```

## 1.2 Frontend architecture and stack

- React 18.3, Vite 6.4, plain JavaScript JSX. No TypeScript, no router library, no state library.
- Hash-based routing in `src/portal.jsx` (`parseRoute`, `#/applications/<id>`).
- Session token is stored in `localStorage` under `sycuagent:token` and sent as `Authorization: Bearer` (`src/api.js`). The server never sets a cookie (see 4.x).
- Role navigation is fixed in `src/App.jsx` (`NAV`): AGENCY, STUDENT, ADMIN, MANAGEMENT.
- i18n: English source strings; `zh` full dictionary plus regex translation of common server messages; `fr`, `ar`, `ru` partial (150 keys) with English fallback; Arabic sets `dir="rtl"`.
- Built by Vite; in Docker, Caddy serves `/srv` and proxies `/api/*` to `api:5190` (same origin).

## 1.3 Backend architecture and stack

- Node.js 22.5+ (engine), ESM. HTTP server is `node:http` (`server/index.js`); no Express/Fastify.
- Route table is an array of `{ method, regex, handler }` in `server/api.js`, assembled by `createApi()` from `authRoutes`, `publicRoutes`, `applicationRoutes`, `studentRequestRoutes`, `studentRoutes`, `admissionRoutes`, `staffRoutes`, `configRoutes`, `notificationRoutes`, `auditRoutes`, `exportRoutes`, plus `/meta` and `/health`.
- Business rules are split between `server/workflow.js` (status machine, quota, eligibility, required documents) and `server/admissions.js` (payments, notices, JW202, arrival, registration).
- Data layer: `server/sql.js` exposes async `get/all/run/tx`. Driver selected by `SYCU_DB_DRIVER` (`sqlite` default, `postgres` in Docker). SQL uses `?` placeholders, rewritten to `$n` for PostgreSQL. Transactions bind the connection with `AsyncLocalStorage`; SQLite serialises transactions with a promise queue.
- Security middleware (in `server/index.js` and `server/api.js`): JSON body size limit, per-IP fixed-window rate limit (400/min, skipped when `SYCU_LOAD_TEST=1`), security headers and CSP, `x-sycu-csrf` header check for cookie sessions (cookie path is unused), password-change gate, agency contract-expired gate.
- Auth: scrypt password hashes (`server/passwords.js`), random 32-byte session tokens hashed with SHA-256 in `sessions`, 12-hour TTL, per-account lockout after 8 failures for 15 minutes, optional TOTP MFA (staff can enroll; not enforced).

## 1.4 Database structure and relationships

PostgreSQL 16.9 (`sycu-agency-db`, loopback 127.0.0.1:5440). 24 tables. Details are in `DATABASE-OVERVIEW.md`. Summary of relationships:

- `agencies` 1—* `users` (agency accounts), 1—* `applications`, 1—* `notifications`.
- `users` 1—* `sessions`, `password_resets`; `users` (agency) 1—* `student_requests` (via `user_id`).
- `students` 1—* `applications` (unique passport per country); `applications` *—1 `majors`, *—1 `intakes`, *—0..1 `agencies`.
- `applications` 1—* `application_events`, `documents`, `notices`, `payment_requests`; `payment_requests` 1—* `payment_submissions`.
- `quotas` unique on `(intake_id, country)` (majors are no longer part of quotas).
- `student_requests` 0..1—0..1 `applications` (`application_id`), 0..1—1 `users`.
- `settings` (key/jsonb), `counters`, `document_requirements`, `outbox`, `jobs`, `exports`, `templates`, `audit_log` (append-only).

## 1.5 Background workers and scheduled tasks

- `server/worker.js`: waits for DB health, then calls `startWorker()` (`server/jobs.js`). No HTTP listener.
- Loop every `SYCU_WORKER_INTERVAL_MS` (default 5000 ms): `runOutbox()` then drains `jobs` of kind `CONTRACT_SWEEP`.
- `runOutbox()` claims up to 100 `QUEUED` rows with `SELECT ... FOR UPDATE SKIP LOCKED` inside a transaction, marks them `SENDING`, delivers, then sets `SENT` or requeues/`FAILED` (max 5 attempts, 30 s × attempts backoff).
- `deliver()` supports: `SYCU_EMAIL_PROVIDER=log` (default) appends to `$SYCU_VAR_DIR/outbox.log`; `webhook` POSTs JSON to `SYCU_EMAIL_WEBHOOK`; `smtp-nodemailer` always throws (not installed).
- `contractSweep()` (also run by `runMaintenance()` in the legacy inline worker): sets expired agency contracts to `EXPIRED`, revokes their sessions, audits; creates `CONTRACT_EXPIRING` notifications for contracts ending within 60 days (max once per 7 days per agency); deletes sessions expired more than 7 days ago. Guarded by advisory lock 731002 in PostgreSQL.
- Scheduled `CONTRACT_SWEEP` jobs are never enqueued by application code; maintenance runs only because the worker loop calls `runOutbox()` every tick, and `contractSweep()` is reached only through queued jobs or `runMaintenance()` (called by `startInlineWorker` in the legacy SQLite process, and by `startWorker` only via jobs). **In the Docker stack with `jobs` empty, the periodic contract sweep does not run.** (Inference from `server/jobs.js` `startWorker` and `server/index.js` `startInlineWorker`.)
- Legacy single-process mode: `SYCU_INLINE_WORKER=1` starts 5 s outbox timer and 60 min maintenance timer inside the API.

## 1.6 Document and file storage

- Files are stored as encrypted blobs: AES-256-GCM, format `iv(12) || authTag(16) || ciphertext`, written to `$SYCU_VAR_DIR/documents/<uuid>.bin` with mode 0600 (`server/documents.js`).
- Key priority: `SYCU_STORAGE_KEY` env, then `SYCU_STORAGE_KEY_FILE` (Docker secret `/run/secrets/storage_key`), then `var/storage.key`; generated on first need.
- Docker: named volume `sycu-agency-documents` mounted at `/app/var/documents` for both `api` and `worker`.
- One storage directory holds: uploaded agency documents, payment proofs, generated/uploaded notices, templates, and export CSVs. Table rows store `storage_key`.
- Upload checks: magic-byte MIME sniff (`%PDF`, JPEG, PNG, MP4), requirement `allowed_mimes`, size limit (`max_kb` or `documents.maxBytes`, default 10 MB in live settings), photo min dimensions, issued-date validity window, EICAR signature and optional ClamAV INSTREAM. Scan result `UNAVAILABLE`/`FAILED` → `QUARANTINED` only when `documents.requireScan !== false` and requirement has no explicit mime list; otherwise `PENDING_REVIEW`.
- No deletion path for stored files exists (`removeStored` is defined but unused). Superseded versions remain on disk and in the DB.
- A check of the live stack found missing files only for fake `test-<uuid>` keys created by `server/tests/postgres.test.js` (`seedAcceptedDocuments`), which inserts rows with a fake `storage_key` and no file. No other key was missing and no extra files were on disk. Live counts are omitted.

## 1.7 Email and notification systems

- In-app notifications: `notifications` table with `audience` in `STAFF | AGENCY | STUDENT`, optional `agency_id` or `user_id`, `read` flag. `GET /api/notifications` (last 50), `POST /api/notifications/:id/read`, `POST /api/notifications/read-all`. Frontend polls every 60 s and shows a bell popover.
- Email: `queueEmail()` inserts into `outbox`; only the worker sends it. The live configuration used the log provider; delivered outbox rows pointed to the container-local log file (not a volume, lost on container recreate). No real recipient had received email from this system.
- Password reset (`POST /api/auth/forgot-password`): creates a hashed token valid 1 hour, audits, and returns `resetToken` in the response only when `SYCU_DEMO !== '0'`. It does **not** call `queueEmail()`. With `SYCU_DEMO=0` in the live configuration, no reset link reached the user.
- Student request acceptance (`POST /api/student-requests/:id/accept`) queues an email with the temporary password and also returns the temporary password to the staff UI.

## 1.8 User roles and permissions

Four roles exist in code and DB (migration 006 added `STUDENT`; README's "three roles" is outdated):

| Role | Access |
| --- | --- |
| `ADMIN` | All routes, including agencies create, accounts (`/users`), settings, payment account, templates, bulk notices, exports, audit. |
| `MANAGEMENT` | Applications, documents review, transitions, payments, notices, capacity, templates, audit, exports, student requests. Cannot create agencies, list accounts, or edit `paymentAccount` and other non-admission settings. |
| `AGENCY` | Own agency only: applications, documents, payment proofs, notices/templates downloads, own agency profile. Agency list and application queries are scoped in SQL and `applicationFor()`. |
| `STUDENT` | One linked application via `student_requests.user_id`; `/student/overview`, `/student/profile`, own documents/notice downloads, rules pages. |

Enforcement points: `sessionUser()` (active user, active/non-suspended/non-expired agency), `applicationFor()` / `appFor()` (agency and student ownership), route-level role checks, `passwordGateExempt` gate for temporary passwords. Agency isolation is enforced server-side and was verified by the December 14 access script (20/20 in `var/access-verification.json`).

## 1.9 Communication between components

- Browser → Caddy (`127.0.0.1:5283`) → static files or `reverse_proxy api:5190` for `/api/*`.
- Browser uses `fetch` with JSON; files returned as binary from API routes; downloads via object URL.
- API and worker → PostgreSQL over the `sycu-agency-internal` Docker network; API pool max 20, worker pool 5.
- API and worker share the document volume and read the same key secret.
- Legacy stack: Vite dev server proxies `/api` to `127.0.0.1:5190`; API serves `dist/` directly.

## 1.10 External service dependencies

- PostgreSQL 16.9 container (only runtime data store).
- Optional ClamAV (`CLAMAV_HOST`, unset).
- Optional generic email webhook (`SYCU_EMAIL_WEBHOOK`, unset; provider is `log`).
- No runtime connection to SYCUMAIN. Export is CSV only (`SYCUMAIN-STUDENT-IMPORT-2026.1` mapping).
- No Redis, no object storage, no SMTP client, no payment gateway. Payment confirmation is manual.
- NPM runtime dependencies: `pg`, `react`, `react-dom` only.

## 1.11 Startup and shutdown

- API (`server/index.js`): top-level await `waitForDatabase(60000)` (poll `SELECT 1`); exit 1 if unreachable. Then `server.listen(PORT, HOST)` (default 5190/127.0.0.1; compose uses 0.0.0.0 inside network). Optional inline worker when `SYCU_INLINE_WORKER=1`. On `SIGINT/SIGTERM`: clear timers, `server.close()`, close DB pool or SQLite handle, force exit after 8 s. Docker `stop_grace_period` 15 s for API, 20 s for worker.
- Worker (`server/worker.js`): wait for DB (60 s), `startWorker()`; on signal close DB pool and exit.
- Migrations are **not** run at startup. `scripts/migrate.js` applies `migrations/*.sql` in name order with advisory lock 731100 and records `schema_migrations`; `--status` lists applied/pending.
- SQLite legacy bootstrap (`server/db.js`, loaded lazily by `server/sql.js` when driver is sqlite): opens/creates `var/sycuagent.db`, applies its own versioned migrations v1–v7 in JS, seeds demo data unless `SYCU_DEMO=0`.
- Web: Caddy starts immediately; `depends_on api healthy`. API healthcheck `curl /api/health`; web healthcheck `wget /`.

## 1.12 Architecture diagram

```mermaid
flowchart LR
  U[Browser\nReact 18 SPA] -->|HTTP :5283| C[Caddy :8080\nstatic /srv + /api proxy]
  C -->|static| S[dist assets]
  C -->|/api/*| A[Node API\nSYCU_ROLE=api]
  A -->|pg pool 20| DB[(PostgreSQL 16.9\nsycu-agency-db)]
  A -->|AES-256-GCM files| V[(volume\nsycu-agency-documents)]
  A -->|secrets| K[[storage_key]]
  W[Node worker\nSYCU_ROLE=worker] -->|pg pool 5| DB
  W -->|read files| V
  W -->|outbox| E{email provider\nlog / webhook}
  A -.->|optional| CL[ClamAV]
  B[Legacy SQLite stack\nnode server/index.js + Vite] -.->|sqlite| L[(var/sycuagent.db)]
  B -.-> V
```
