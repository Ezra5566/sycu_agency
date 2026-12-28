# SYCU Agency Admissions System — architecture

Version 2.1. Supersedes the Phase 1B description of a single-process SQLite system.

## What runs

```
browser
  │  http://127.0.0.1:5283
  ▼
Caddy  (sycu-agency-web, port 8080 in the container)
  │  static SPA from /srv        /api/*  →  reverse_proxy api:5190
  ▼
Node API  (sycu-agency-api)  ──┐
                               │  pg pool (max 20)
Node worker  (sycu-agency-worker) ──┤
                               ▼
PostgreSQL 16.9  (sycu-agency-db, 127.0.0.1:5440 on the host, never public)
                               ▲
document volume  sycu-agency-documents  (AES-256-GCM files)
encryption key    Docker secret storage_key (not in the image, not in the DB volume)
```

* One image, two roles: `SYCU_ROLE=api` listens, `SYCU_ROLE=worker` only processes jobs.
* The legacy development stack still runs the same code on SQLite:
  `PORT=5190 node server/index.js` and Vite on 5183.
* Docker project name: `sycu-agency`. Containers, network and volumes all use that
  prefix. Nothing is shared with `sycumain` or `sycumain-v2`.

## Code layout

| File | Responsibility |
| --- | --- |
| `server/sql.js` | The only database entry point. Async `get`/`all`/`run`/`tx`, `?` to `$n` placeholder rewrite, AsyncLocalStorage transaction binding, PostgreSQL type parsers, pool. Driver chosen by `SYCU_DB_DRIVER`. |
| `server/store.js` | Domain-neutral data helpers: settings with a 2 s cache, counters, audit hash chain, notifications, outbox. All async. |
| `server/db.js` | SQLite bootstrap only: opens the file, applies SQLite migrations, seeds demo data. Loaded only when the driver is SQLite. |
| `server/api.js` | HTTP routes, validation, response shapes. Business rules live in `workflow.js`. |
| `server/workflow.js` | Status machine, eligibility, quota reservation/consumption/release, transitions. Uses row locks and a status guard. |
| `server/auth.js` | Sessions, login throttle, TOTP helpers. |
| `server/documents.js` | AES-256-GCM storage, MIME sniffing, checksums, ClamAV client. |
| `server/pdf.js` | PDF notice rendering, no external dependency. |
| `server/jobs.js` | Outbox delivery and maintenance jobs; claim with `FOR UPDATE SKIP LOCKED`. |
| `server/index.js` | HTTP server, logging, rate limit, security headers, startup database wait, graceful shutdown. |
| `server/worker.js` | Standalone worker process. |
| `migrations/*.sql` | Versioned PostgreSQL schema. Applied by `scripts/migrate.js`, never at startup. |

## Data model notes

* Business keys are text ids (`USR-…`, `AGY-…`, `SYCU-A-…`); passports are unique on
  `(passport_normalized, passport_country)`.
* `users.email` is `citext`, so sign-in is case-insensitive like the old SQLite
  `COLLATE NOCASE`.
* Boolean columns are `smallint` with `CHECK IN (0,1)`. This keeps the existing
  `Boolean(row.flag)` mapping and the JSON contract unchanged.
* JSON columns (`settings.value`, `students.academic`, `notices.snapshot`,
  `jobs.payload`) are `jsonb`; the API accepts objects and strings.
* `audit_log` has a trigger that rejects UPDATE and DELETE. The hash chain is written
  under a transaction advisory lock, so concurrent requests cannot fork it.
* Counters use `INSERT … ON CONFLICT DO UPDATE … RETURNING value` in one statement.
  Two statements allowed two requests to read the same value and create duplicate
  application references during the load test; the single statement fixes that.

## Concurrency rules

* Capacity: `SELECT … FOR UPDATE` on the quota row, then a conditional
  `UPDATE … WHERE reserved + consumed < capacity`; a zero row count is a 409.
* Decision: `UPDATE applications … WHERE id = ? AND status = ?`. A second writer
  receives 409 `conflict` instead of applying the decision again.
* Submission: `UPDATE … WHERE status IN ('DRAFT','INFORMATION_REQUIRED')`.
* Audit: `pg_advisory_xact_lock` before reading the chain tail.
* Outbox and jobs: `FOR UPDATE SKIP LOCKED`, attempts counter, backoff column.
  A worker crash returns the row to `QUEUED` after the retry delay.

## Configuration

| Variable | Meaning |
| --- | --- |
| `SYCU_DB_DRIVER` | `sqlite` (default) or `postgres`. |
| `DATABASE_URL` | PostgreSQL connection string. Required for the `postgres` driver. |
| `SYCU_DB_POOL` | Pool size, default 20. |
| `SYCU_VAR_DIR` | Runtime directory. `/app/var` in the container. |
| `SYCU_STORAGE_KEY` / `SYCU_STORAGE_KEY_FILE` | Document key, 64 hex characters. Prefer the file secret. |
| `SYCU_ROLE` | `api` or `worker`. |
| `SYCU_INLINE_WORKER` | `1` runs outbox and maintenance inside the API. Used only by the legacy single-process SQLite stack. |
| `SYCU_TRUST_PROXY` | `1` trusts `X-Forwarded-For`. Set behind Caddy, never directly. |
| `SYCU_SECURE` | `1` adds HSTS. Set it behind TLS. |
| `SYCU_LOAD_TEST` | `1` disables the per-IP rate limit. Only in `compose.loadtest.yaml`. |
| `SYCU_EMAIL_PROVIDER` | `log` writes to `var/outbox.log`; `webhook` posts JSON to `SYCU_EMAIL_WEBHOOK`. |
| `CLAMAV_HOST` | Optional `host:port` for clamd. |

## Known limits

* TLS is not terminated in this stack. Caddy runs plain HTTP on loopback (5283).
  Add certificates and `SYCU_SECURE=1` before any public exposure.
* Migrations are a manual step: `docker compose run --rm migrate`.
* Logs are JSON on stdout; Docker handles rotation.
* No Redis: the worker queue is a PostgreSQL table, which is enough at the measured
  load. Add Redis only if a measured queue backlog requires it.
* MFA exists in the API but is not enforced for staff yet.
* The SQLite driver remains for the legacy development stack. It is not the target
  architecture and should be removed after the transition is approved.
