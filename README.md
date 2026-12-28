# SYCU Agency Admissions System

Agency-facing international admissions for Shenyang City University. Approved recruitment agencies submit student applications, upload documents, and download official notices. Admin and Management staff control agencies, contracts, capacity, eligibility, document review, admission decisions, notices and SYCUMAIN student exports.

This application is independent of SYCUMAIN. It has its own database, storage, secrets and deployment. It does not connect to SYCUMAIN at runtime.

## Stack

- React 18 + Vite 6 (frontend, unchanged)
- Caddy serves the built assets and proxies `/api`
- Node 22.5+ HTTP server
- PostgreSQL 16.9 in Docker for the target stack; SQLite (`node:sqlite`) for the legacy development stack
- AES-256-GCM encrypted private document storage
- Dependency-free PDF generator for notices
- Sidecar worker for the email outbox and scheduled maintenance

## Roles

| Role | Scope |
| --- | --- |
| `ADMIN` | Full access: agencies, accounts, settings, capacity, audit, exports |
| `MANAGEMENT` | Admissions: agencies, contracts, applications, documents, decisions, notices, capacity, audit, exports |
| `AGENCY` | Only its own agency's applications, documents and notices |

Agency isolation is enforced in SQL queries and route guards, not only in the UI.

## Quick start — Docker stack (PostgreSQL)

```bash
cp .env.example .env              # set POSTGRES_PASSWORD
mkdir -p secrets
cp var/storage.key secrets/storage.key   # or generate: openssl rand -hex 32 > secrets/storage.key
chmod 600 secrets/storage.key

docker compose up -d db
docker compose run --rm migrate           # schema, once per release
docker compose up -d                      # api, worker, web
docker compose ps
```

The portal is then at `http://127.0.0.1:5283`, and the API health endpoint is
`http://127.0.0.1:5283/api/health`. PostgreSQL listens on `127.0.0.1:5440` for local
tools only. Migrations never run on application start.

Useful commands:

```bash
docker compose logs -f api worker
docker compose exec db psql -U sycu_agency -d sycu_agency
docker compose exec api node scripts/migrate.js --status
docker compose down            # keeps the named volumes
```

## Quick start — legacy SQLite stack

```bash
npm install
npm run build
PORT=5190 node server/index.js   # API and static files
npm run dev                      # Vite on 5183, proxies /api to 5190
```

This stack still runs and is kept as the migration baseline. It writes
`var/sycuagent.db`; the PostgreSQL stack runs from a separate volume regardless of
this one.

## Demo accounts — development only

| Role | Email | Password |
| --- | --- | --- |
| Admin | admin@sycu.edu.cn | `SycAgent!2026` |
| Management | admissions@sycu.edu.cn | `SycAgent!2026` |
| Agency (Northline) | priya@northline.edu | `SycAgent!2026` |
| Agency (Cedar) | linh@cedarco.edu.vn | `SycAgent!2026` |

The verified development accounts (`admin.dev@…`, `management.dev@…`,
`agency.dev@northline.edu`) live in `var/dev-accounts.json`, mode 0600. Regenerate
them with `npm run dev:accounts`.

On an empty SQLite database the server seeds configuration, majors, intakes, quotas and
the records above. With `SYCU_DEMO=0` it creates only the bootstrap admin from
`SYCU_ADMIN_EMAIL` and `SYCU_ADMIN_PASSWORD` (first login forces a password change).
The PostgreSQL schema is created empty by `scripts/migrate.js`; use
`scripts/migrate-sqlite-to-pg.js` to load the development data. Never seed demo data
in production.

## Configuration

| Variable | Default | Purpose |
| --- | --- | --- |
| `PORT` | `5190` | HTTP port |
| `HOST` | `127.0.0.1` | Bind address |
| `SYCU_DB_DRIVER` | `sqlite` | `sqlite` or `postgres` |
| `DATABASE_URL` | unset | PostgreSQL connection string |
| `SYCU_DB_POOL` | `20` | PostgreSQL pool size |
| `SYCU_ROLE` | `api` | `api` or `worker` |
| `SYCU_INLINE_WORKER` | `0` | `1` runs the outbox and maintenance inside the API (legacy stack) |
| `SYCU_VAR_DIR` | `./var` | Runtime directory; `/app/var` in containers |
| `SYCU_DB_PATH` | `$SYCU_VAR_DIR/sycuagent.db` | SQLite file |
| `SYCU_STORAGE_KEY` | generated in `var/storage.key` | 64 hex characters for document encryption |
| `SYCU_STORAGE_KEY_FILE` | unset | Path to the key file, for Docker secrets |
| `SYCU_SECURE=1` | off | Adds HSTS (use behind HTTPS) |
| `SYCU_TRUST_PROXY=1` | off | Use `X-Forwarded-For`. Set it only behind the reverse proxy. |
| `SYCU_DEMO=0` | on | Production mode: no demo data, reset tokens not returned |
| `SYCU_ADMIN_EMAIL` / `SYCU_ADMIN_PASSWORD` | unset | Bootstrap admin for an empty SQLite database |
| `SYCU_EMAIL_PROVIDER` | `log` | `log` or `webhook` (with `SYCU_EMAIL_WEBHOOK`) |
| `CLAMAV_HOST` | unset | `host:port` of clamd for INSTREAM scanning |
| `SYCU_LOAD_TEST=1` | off | Disables the per-IP rate limit. Load runs only. |

Keep `var/`, `.env` and `secrets/` out of source control. Back up the database,
`var/documents/` and the key together: losing the key makes documents unreadable.

## Architecture

```
server/
  sql.js          Async SQL layer for SQLite and PostgreSQL, transactions, pool
  store.js        Settings, counters, audit chain, notifications, outbox
  db.js           SQLite bootstrap and seed (legacy stack only)
  index.js        HTTP server, security headers, startup wait, shutdown
  worker.js       Standalone background worker
  jobs.js         Outbox delivery and maintenance with SKIP LOCKED claims
  api.js          Route table, serializers, access control
  auth.js         Sessions, login throttle, TOTP
  passwords.js    scrypt hashing and password rules
  workflow.js     State machine, eligibility, slot control
  documents.js    Validation, malware scan, encryption, storage
  pdf.js          Official notice PDFs
  student-number.js  Institutional student number policy and assignment
  tests/          API tests (SQLite) and PostgreSQL concurrency tests
migrations/       Versioned PostgreSQL schema
scripts/          migrate, migrate-sqlite-to-pg, snapshot, backup, restore-check, load-test
Dockerfile.api    API and worker image (non-root)
Dockerfile.web    Vite build served by Caddy
compose.yaml      Project `sycu-agency`
```

## Application states

```
DRAFT -> SUBMITTED -> UNDER_REVIEW -> PRE_ADMISSION_APPROVED -> PRE_ADMISSION_ISSUED
      -> DOCUMENTS_PENDING -> DOCUMENTS_UNDER_REVIEW -> DOCUMENTS_ACCEPTED
      -> ADMISSION_APPROVED -> ADMISSION_NOTICE_ISSUED -> VISA_DOCUMENT_PENDING
      -> VISA_DOCUMENT_READY -> COMPLETED
```

Plus `INFORMATION_REQUIRED`, `DOCUMENTS_REQUIRED`, `DECLINED` and `WITHDRAWN`.
Transitions, required notes and role permissions are defined once in
`server/workflow.js`. Every transition writes an application event and an audit record.

Document status is independent: `QUARANTINED`, `PENDING_REVIEW`, `ACCEPTED`,
`REJECTED`, `SUPERSEDED`. Replaced versions are never deleted.

## Capacity

- Quotas are per intake, major and country (`*` means all countries).
- Pre-admission approval locks the quota row (`SELECT … FOR UPDATE` on PostgreSQL) and
  updates it with `reserved + consumed < capacity`. Two staff members cannot take the
  same last seat; the loser receives 409.
- Admission approval converts reserved to consumed.
- Declines and withdrawals release a reservation.
- Every status change is guarded by the expected current status, so a repeated
  decision returns 409 instead of applying twice.
- Capacity changes require a reason and are audited.

## Documents

- PDF, JPEG or PNG only, validated by magic bytes.
- Size limit comes from settings (10 MB default).
- Files are encrypted with AES-256-GCM before they reach disk.
- Checksums (SHA-256), uploader, reviewer, version and replacement history are stored.
- EICAR test content is rejected. ClamAV is used when `CLAMAV_HOST` is set.
- If scanning is required but unavailable, uploads stay `QUARANTINED`.
- Downloads use authenticated API requests, not public URLs. Each download is audited.
- In Docker the key is a mounted secret and files live in `sycu-agency-documents`.

## SYCUMAIN export and student numbers

The export matches the real importer (`POST /api/v1/students/import`), which accepts
`student_id`, `first_name`, `last_name` and `email`. Mapping version
`SYCUMAIN-STUDENT-IMPORT-2026.1`.

- The passport number stays the business identity of the student record. The importer
  does not accept passport fields, so they are not in the CSV. This is a documented
  limitation, not a hidden conversion.
- The institution's student number is issued once, at export:

  ```
  pattern: SYCU-{year}-{seq:6}   scope: intake
  tokens:  {year} {intake} {major} {seq} {seq:N}
  ```

  It is stored in `students.student_no` with a unique constraint, together with
  `student_no_issued_at`, and it never changes. The pattern is the `studentNumber`
  setting; confirm the real format with the registrar before the first production
  issue.
- Accounts created by the importer have no password and are activated by link.

The preview reports missing fields, duplicate passports and repeated exports. Each
generated file records the actor, intake, student IDs, mapping version and checksum;
the file is encrypted at rest.

## Audit

`audit_log` is append-only. PostgreSQL triggers abort `UPDATE` and `DELETE`; SQLite
uses triggers too. Rows carry actor ID/name/role, agency, action, entity, summary,
reason, request ID and a SHA-256 hash chained to the previous record. Concurrent writers
serialise on a transaction advisory lock, so the chain cannot fork. Admin and Management
can read the history; no API can change it.

## Background work

The worker service delivers the email outbox and runs maintenance (contract expiry,
expiring-contract notices, session cleanup). Rows are claimed with
`FOR UPDATE SKIP LOCKED`, attempts are counted and failures back off. A crash returns
the row to the queue instead of losing it.

Email delivery writes to the worker log by default (`SYCU_EMAIL_PROVIDER=log`); set
`webhook` to post JSON to a provider. A missing provider never blocks local testing.

## Backups and restore

Docker stack:

```bash
node scripts/backup.js                     # pg_dump + documents + key + manifest
node scripts/restore-check.js backups/<dir> # restores into a scratch database and checks it
```

The restore drill decrypts files with the backed-up key and compares counts with the
manifest. The live database is untouched. For the legacy SQLite stack, snapshot with:

```bash
node scripts/snapshot.js                   # VACUUM INTO plus documents and key
```

## Migration from SQLite

```bash
node scripts/snapshot.js                                   # consistent baseline
docker compose up -d db
docker compose run --rm migrate                            # PostgreSQL schema
DATABASE_URL=postgres://... node scripts/migrate-sqlite-to-pg.js \
  --sqlite var/snapshots/<stamp>/sycuagent.db
```

The utility validates row counts, foreign keys, quota invariants, the audit hash chain,
document checksums and PDF decryption. It refuses a non-empty target unless
`--replace` is given. See `docs/PHASE2-REPORT.md` for the measured results.

## Tests

```bash
npm test                                  # SQLite workflow suite, temporary database
SYCU_API=http://127.0.0.1:5283 \
  DATABASE_URL=postgres://... SYCU_DB_DRIVER=postgres \
  node --test server/tests/postgres.test.js   # last-seat race, repeat decisions, audit chain
npm run verify:access                     # roles, isolation, first-login gate
npm run verify:e2e                        # full lifecycle against a running stack
npm run load:test                         # synthetic mixed load (dedicated server only)
```

Set `SYCU_API` (and `SYCU_DB_DRIVER` + `DATABASE_URL` for the scripts that inspect the
database) to point them at another stack.

## Known gaps

- No TLS in the Docker stack yet: Caddy serves HTTP on loopback. Add certificates and
  `SYCU_SECURE=1` before public exposure.
- Notice PDFs use built-in Latin fonts. Non-Latin names are transliterated away;
  official names are stored in the database.
- Interface translations are complete for English and Chinese. French, Arabic and
  Russian are selectable and fall back to English; Arabic sets RTL.
- MFA (TOTP) can be enrolled and used by staff, but enforcement is not switched on.
- The SQLite driver remains for the legacy stack and should be removed after the
  transition is approved.
- No off-host backup target is configured.
