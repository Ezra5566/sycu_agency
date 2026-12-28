# Phase 2 report — PostgreSQL, Docker and architecture stabilisation

Date: 14 December 2026. Everything below was run on this machine and the numbers
come from the saved outputs. Anything not verified is marked as not verified.

## 1. SYCUMAIN protection

Inspected before starting Docker:

* Docker contexts: `default`, `desktop-linux` (daemon was stopped).
* Existing containers: `school-portal-*` (projects `sycumain`, `sycumain-v2`,
  `school-portal-prod`) and unrelated projects, all `Exited`.
* Restart policy of the SYCUMAIN services is `unless-stopped`.

Starting Docker Desktop did **not** start any existing container: `docker ps -a`
still showed every SYCUMAIN container as `Exited`. No SYCUMAIN container, volume,
network, image, environment file or database was created, changed, started or
removed. No prune command of any kind was run.

The new stack uses only these names:

| Kind | Name |
| --- | --- |
| Compose project | `sycu-agency` |
| Containers | `sycu-agency-api`, `sycu-agency-web`, `sycu-agency-worker`, `sycu-agency-db`, `sycu-agency-migrate` |
| Network | `sycu-agency-internal` |
| Volumes | `sycu-agency-pgdata`, `sycu-agency-documents` |
| Host ports | `5283` (web), `127.0.0.1:5440` (database, loopback only) |

The database is a separate PostgreSQL service with its own user and database. It
shares no credential, port, volume or network with SYCUMAIN.

## 2. Baseline snapshot

`node scripts/snapshot.js` produced `var/snapshots/2026-12-14T03-45-58-879Z`:

* database copy written with `VACUUM INTO` while the API was running (WAL included),
* all 45 document files, `storage.key`, `outbox.log`, `dev-accounts.json`,
* `manifest.json` with row counts, integrity result and SHA-256 of the database and key.

Verification: `PRAGMA integrity_check` = `ok`, every table count identical in the copy,
database SHA-256 `ad8c5f54…ba83`, key SHA-256 `a477126e…1277`.

The original SQLite database is still in place and still serves the legacy stack on
port 5190. It was not deleted or overwritten.

## 3. What was built

* `server/sql.js`: one async SQL interface for SQLite and PostgreSQL. Placeholder
  rewrite, transaction binding through AsyncLocalStorage, PostgreSQL type parsers.
* `server/store.js`, `server/jobs.js`, `server/worker.js`, `server/student-number.js`.
* `server/api.js`, `server/auth.js`, `server/workflow.js`, `server/index.js`,
  `server/documents.js` converted to the async layer. The conversion was mechanical
  and then corrected against the test suite; 129 synchronous call sites were replaced.
* `migrations/001_init.sql`, `002_export_mapping.sql` and `scripts/migrate.js`.
* `scripts/migrate-sqlite-to-pg.js`, `scripts/snapshot.js`, `scripts/backup.js`,
  `scripts/restore-check.js`, `server/tests/postgres.test.js`.
* `Dockerfile.api` (multi-stage, non-root `node`), `Dockerfile.web` (Vite build then
  Caddy), `Caddyfile`, `compose.yaml`, `compose.loadtest.yaml`, `.dockerignore`,
  `.env.example`, `secrets/storage.key` (0600).
* PostgreSQL schema: identity columns, `citext` email, foreign keys, check
  constraints, indexes on the query patterns, audit immutability trigger, `jobs` table,
  `outbox` retry columns, `students.student_no`.

The frontend was **not** rewritten: same React 18 and Vite code, same routes, same
i18n and RTL behaviour. It is only built differently and served by Caddy with SPA
fallback, one-year caching for `/assets/*` and `no-cache` for HTML.

## 4. Data migration

Source: the verified snapshot, opened read-only. Target: the new PostgreSQL 16.9
container. Utility: `scripts/migrate-sqlite-to-pg.js` (repeatable, `--replace`).

Result of the first run (`ok: true`):

| Table | SQLite | PostgreSQL |
| --- | --- | --- |
| agencies | 6 | 6 |
| users | 14 | 14 |
| students | 10 | 10 |
| applications | 10 | 10 |
| application_events | 136 | 136 |
| documents | 24 | 24 |
| notices | 18 | 18 |
| audit_log | 234 | 234 |
| notifications | 129 | 129 |
| outbox | 55 | 55 |
| exports | 3 | 3 |
| quotas | 15 | 15 |
| majors / intakes / settings / counters | identical | identical |

Also verified in that run:

* foreign keys: 0 orphan rows across 9 relationships,
* quota invariant `reserved + consumed <= capacity`: 0 violations,
* audit hash chain: 234 rows, recomputed, valid,
* 42 stored files (documents and notices) decrypted with the key, SHA-256 matched the
  database, PDFs start with `%PDF-`,
* internal ids preserved, sequences set to `MAX(id)` after import.

Run the same check yourself:
`node scripts/migrate-sqlite-to-pg.js --sqlite <snapshot>/sycuagent.db --replace`.

## 5. Backup and restore drill

`node scripts/backup.js` writes `database.dump` (`pg_dump -Fc`), `documents.tar.gz`
from the Docker volume, `storage.key` (0600) and a manifest with SHA-256 values.

`node scripts/restore-check.js <dir>` restores the dump into a scratch database
`sycu_agency_restore_check` inside the same container, compares counts with the
manifest, extracts the document archive, decrypts files with the backed-up key, and
drops the scratch database. The live database is not touched.

Measured result: `ok: true`, users 17, applications 24, documents 36, audit 395,
notices 24, exports 5, five documents decrypted, no problems.

## 6. Regression results

| Check | Where | Result |
| --- | --- | --- |
| `npm test` (SQLite, temporary data dir) | host | 5/5 pass |
| `npm run build` | host | pass |
| `scripts/verify-access.js` | `http://127.0.0.1:5283` (PostgreSQL) | 20/20 pass |
| `scripts/e2e-dev.js` | `http://127.0.0.1:5283` (PostgreSQL) | 50/50 pass |
| `server/tests/postgres.test.js` | stack + database | 5/5 pass |
| Legacy stack | `http://localhost:5190` (SQLite) | health, login and dashboard respond |

The PostgreSQL tests cover: two staff taking the same last seat (one 200, one 409, one
seat reserved, no oversubscription), a repeated decision (one 200, one 409, one event
row), a double submission (one 200, one 409), the audit chain after concurrent writes
(5,341 rows recomputed, 0 breaks), and pool health.

All three roles were re-verified: ADMIN, MANAGEMENT and AGENCY sign in, see their
correct dashboard, cannot cross role boundaries, and an agency cannot read another
agency's application (404).

## 7. Load test

Server: this Mac, Docker Desktop, PostgreSQL 16.9 with `shared_buffers=256MB`,
API pool 20. Load generator and containers share the same machine, so the client is
part of the limit. Rate limiting was disabled only for these runs through
`compose.loadtest.yaml`; all other behaviour is unchanged.

| Run | Users | Think | Requests | p50 | p95 | p99 | Errors |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Normal | 100 | 300 ms | 12,432 (274 rps) | 40 ms | 186 ms | 292 ms | 0 server, 0 network |
| Stress | 250 | 800 ms | 12,663 (274 rps) | 68 ms | 305 ms | 463 ms | 0 server, 0 network |
| Through Caddy | 20 | 1200 ms | 509 (19 rps) | 13 ms | 25 ms | 49 ms | 0 |

The 442/492 non-200 responses in the first two runs are `409` refusals from invalid
transitions that the script deliberately attempts; no `5xx` occurred.

Resources during the 250-user run: API peak 117% CPU and 198 MiB RSS, database peak
371% CPU and 124 MiB, worker below 0.5% and 39 MiB. PostgreSQL connection count peaked
at 22 (pool 20 plus the worker and the measurement session).

Data integrity after the load: quota oversubscription 0, duplicate application
references 0, failed outbox 0, queued outbox 0, audit chain 5,341 rows with 0 breaks,
1,153 applications and 4,823 events written.

Targets: p95 below 500 ms for ordinary API operations at 100 users. Measured p95 is
186 ms, and the system stays correct at 250 users. Throughput is limited by the single
load generator at about 274 rps; this run does **not** show the server's ceiling above
that figure.

### Defect found by the load test

`nextCounter` used two statements (increment, then read). Under concurrency two
requests read the same value and produced duplicate `SYCU-A-…` references: 13 requests
returned `500 duplicate key applications_ref_key`. Fixed by a single
`INSERT … ON CONFLICT … RETURNING value`; the reruns above have zero `5xx` and zero
duplicate references.

## 8. Student number and SYCUMAIN compatibility

The previous export mapping was written from a guess. It had no `student_id`, so the
file could not pass `POST /api/v1/students/import`, which needs `student_id`,
`first_name`, `last_name`, `email`.

Changes:

* Mapping `SYCUMAIN-STUDENT-IMPORT-2026.1` with exactly those four columns, in that
  order. Migration `002_export_mapping.sql` replaces the stored guess, and the data
  migration rewrites it during import.
* Passport number stays the business identity of the student record and is **not**
  exported, because the importer does not accept it. This is documented, not hidden.
* Student number is issued once, at export, never reused and never changed:
  * default pattern `SYCU-{year}-{seq:6}`, `scope: intake` (sequence restarts per intake),
  * tokens `{year}`, `{intake}`, `{major}`, `{seq}`, `{seq:N}`,
  * stored in `students.student_no` with a unique constraint and `student_no_issued_at`,
  * the assignment is idempotent inside a transaction and refuses a collision.

The institution can change the pattern through the `studentNumber` setting. This is a
proposal: confirm the real format with the registrar before the first production
issue. Accounts are created by the importer without a password and activated by link,
so no password field is exported.

## 9. What is running now

| Service | URL |
| --- | --- |
| New frontend (Caddy, PostgreSQL) | `http://127.0.0.1:5283` |
| New API health through the proxy | `http://127.0.0.1:5283/api/health` |
| PostgreSQL (loopback, development only) | `127.0.0.1:5440` |
| Legacy SQLite frontend | `http://localhost:5183` |
| Legacy SQLite API | `http://localhost:5190` |

Useful commands: `docker compose ps`, `docker compose logs -f api worker`,
`docker compose run --rm migrate`, `node scripts/backup.js`,
`node scripts/restore-check.js <dir>`.

The Docker stack runs with `SYCU_DEMO=0` in `.env`, so the login page shows no demo
account hints and password-reset links are not returned in the response. The
development accounts from `var/dev-accounts.json` sign in normally.
Sign in at `http://127.0.0.1:5283` with `management.dev@sycu.edu.cn` (password in
`var/dev-accounts.json`) to look at the pages. The interface was not visually reviewed
in this phase because no UI code changed.

## 10. Not done, and honest limits

1. No TLS certificate. Caddy serves HTTP on loopback; add certificates and
   `SYCU_SECURE=1` before public access.
2. Migrations are manual. There is no automatic upgrade on container start, by design.
3. MFA still exists but is not enforced for staff accounts.
4. The email provider adapter supports `log` and a generic `webhook`. SMTP is not
   installed; the `smtp-nodemailer` option fails fast with a clear message. No local
   mail-testing container (for example Mailpit) was added; the worker log is enough to
   test the outbox, and a Mailpit service can be added to `compose.yaml` later without
   code changes if the webhook provider points at it.
4a. Resource monitoring uses Docker statistics and the health endpoints. There is no
   metrics collector or alerting.
5. The API and the worker share one image; only the command differs.
6. Docker Desktop must be running; containers restart with the daemon because of
   `restart: unless-stopped`.
7. Load figures come from one host with the generator on the same machine. They show
   correctness and latency at 100 and 250 users, not the maximum capacity.
8. The legacy SQLite stack still exists as the fallback and was not removed. Do not
   run both stacks against the same document key for new uploads if you later choose
   one; the key is the same, so both can read existing files.
9. No off-host backup is configured. `scripts/backup.js` writes to a local directory.
10. The UI was not changed in this phase, so nothing new was visually reviewed.
