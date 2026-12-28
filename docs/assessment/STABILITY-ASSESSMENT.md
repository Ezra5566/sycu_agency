# 4. Stability Assessment

Scope: functional reliability of the code as shipped on 2026-12-28. Evidence is file/line inspection plus the checks I ran (isolated SQLite test, build, read-only live DB/volume checks, stack start). Items found in code inspection are marked "code inspection"; live observations are marked "observed".

## 4.1 Unhandled exceptions and error paths

1. **Body-size rejection destroys the socket before the response (code inspection).** `server/index.js:42-51`: when the body passes `MAX_BODY`, `readBody` rejects with 413 and immediately calls `req.destroy()`. The outer handler then tries to write JSON on a destroyed socket. Clients can see a network error instead of the 413 message. Related limit mismatch: `MAX_BODY` is 16 MiB (`server/index.js:27`) and the upload transport is base64 JSON (+33%), so the largest actual file is ~12 MiB, while `documents.maxBytes` is 10 MiB and requirement `09_SELF_INTRO_VIDEO.max_kb` is 102400 (100 MiB). The required two-minute video fails with 413 for any file over ~12 MiB. Impact: required document cannot be submitted.
2. **Unique-constraint violations surface as 500 (code inspection).** Examples: agency `ref` built from `COUNT(*)+1` (`server/api.js:1215-1216`), `notices` version computed then inserted (`server/admissions.js:83-97`), user creation checks email then inserts. Concurrent calls can violate constraints and return a generic 500 (`server_error`) instead of 409. Impact: rare under normal load; possible during concurrent bulk or staff actions.
3. **Unchecked row counts on payment confirm/reject (code inspection).** `server/admissions.js:447-450` and `:478-480`: submission update has no status guard; request update has `WHERE status = 'PROOF_SUBMITTED'` but `changes` is not checked. Two staff clicking confirm at the same time can both write events/notifications and return 200. Impact: duplicate audit/event rows, no wrong money state.
4. **No global error boundary in React (code inspection).** `src/main.jsx`, `src/App.jsx` have no error boundary. A render exception on one page blanks the app until reload. Page-level API errors are handled by `ErrorState` in most pages; `Policy.jsx` loads with toast only and leaves `config` null → forever `<Loading />` if initial fetch fails.

## 4.2 Broken routes / missing API implementations

- All routes referenced in `src/**` exist in the server route table, except `POST /templates/:id/version` has no frontend caller and `GET /payments` has no dedicated page. No 404 route references found.
- `GET /api/payments` (`server/admissions.js:377-397`) joins `agencies` with an inner join. Direct student applications have `agency_id IS NULL` (migration 006), so their payment requests are dropped from the list. Confirmed by SQL inspection.
- `openPaths` includes `/meta`; the login page calls `/meta` before auth. `/meta` omits `paymentAccount` and `payments` for AGENCY/STUDENT but includes `demoAccounts` when login hints are enabled (`server/api.js:1843`).

## 4.3 Incorrect frontend/backend integration

- **Agency dashboard counters** (`server/api.js:1244-1246`) add counts for statuses removed in migration 003 (`DOCUMENTS_PENDING`, `VISA_DOCUMENT_PENDING`, `VISA_DOCUMENT_READY`). They are always 0; the `preAdmission` and `admissions` tiles undercount. Cosmetic but misleading.
- **Cookie auth is dead code.** `SESSION_COOKIE` is read (`server/api.js:1875, 1882`) but the login route never sets `Set-Cookie`. Frontend uses Bearer tokens from `localStorage`. The CSRF check for cookies never triggers in practice. Risk: token readable by any XSS; CSP is strict (`script-src 'self'`) so risk is reduced, but no HttpOnly cookie session exists.
- **Settings vs eligibility:** `Settings.jsx` edits `maxAge` and `ageReference` only and overwrites `eligibility` with `{ maxAge, ageReference, restrictedCountries }`, keeping other fields through spread? It spreads `values.eligibility` (loaded whole) — minAge preserved. Policy page edits min/max. No conflict.
- **Frontend status lists:** `ApplicationDetail.jsx` `STAFF_ACTIONS` has no manual action for `JW202_PROCESSING`, `ARRIVED`, `REGISTRATION_PENDING`; those use dedicated panels in the same page (verified by code presence of payment/arrival/registration handlers). `INITIAL_ACCEPTED` shows only Decline in the generic action bar; Pre-admission notice panel handles issuance.

## 4.4 Inconsistent database state

Observed on live PostgreSQL (read-only queries, 2026-12-28):

- Quota invariant: 0 rows with `reserved + consumed > capacity`; 0 duplicate application refs; 0 applications with missing major/intake; 0 orphan documents; 0 files on disk without a DB row; 0 quota-less active duplicate passports.
- **Accepted-document rows** were found that point to non-existent storage keys `test-<uuid>` (status `ACCEPTED`). They were inserted by `server/tests/postgres.test.js:71-80` (`seedAcceptedDocuments`) which writes DB rows without files. They pollute the live DB and make "accepted documents" counts wrong; opening them returns 404.
- **Legacy/QA data in live DB:** legacy catalogue majors (`SYCU-B-*`) and a `QA-*` major were active alongside the official `CHINESE-*` majors; agencies named `QA…`/`E2E…` and their applications existed; legacy intakes were OPEN while `2027-SPRING` was CLOSED. Fees had no entry for the legacy majors and their degree was `Bachelor` (not `Undergraduate`), so `computeAmount()` returned 409 `fee_missing` for them.
- Quota rows included malformed legacy country values and separate `*` rows across intakes.

## 4.5 Failed or incomplete transactions

- **Quota release bug (code inspection, high impact).** `server/workflow.js:81` defines `RESERVED_STATUSES` as everything from `INITIAL_ACCEPTED` to before `REGISTERED`, which includes `ADMISSION_APPROVED`, `ADMISSION_NOTICE_ISSUED`, `PROVINCIAL_REVIEW`, `JW202_PROCESSING`, `JW202_ISSUED`, `AWAITING_ARRIVAL`, `ARRIVED`, `REGISTRATION_PENDING`. `transition()` at line 526 calls `releaseSlot()` on `DECLINED`/`WITHDRAWN` from any of those. But the seat was already converted from reserved to consumed at `ADMISSION_APPROVED` (`consumeSlot()`, line 525). `releaseSlot()` (`workflow.js:272-275`) decrements `reserved` unconditionally when `reserved > 0`. So declining a student at provincial review (the only allowed decline after formal admission) subtracts one reservation that belongs to another student and leaves `consumed` unchanged. Impact: capacity report becomes wrong; a later applicant can be refused a seat that does not exist, or the invariant can hide an oversell. This path is reachable through `POST /applications/:id/provincial-review` with `decision: REJECTED`.
- **Partial writes without a transaction.** `issueNotice()` inserts a notice row and then calls `transition()` (`server/admissions.js:124-167`, 170-178, 206-214). If the transition fails (status changed concurrently, quota error or DB error), the notice row and stored PDF remain but the application status does not change. Same pattern in `recordPaymentRequestRoute()` (`admissions.js:301-318`: payment request created, then transition may fail) and `createPaymentRequest` + `account` snapshot. Impact: orphan notice/payment records, retry creates version 2.
- **Payment confirmation/event writes** are separate statements without one transaction (`admissions.js:438-461`). A crash between them leaves payment `CONFIRMED` without the application event/status change.
- `submitApplication()` and `transition()` are correctly wrapped in `tx()` with status guards. `createStudentApplication` and `/student/profile` wrap student + application + event in `tx()`. Good.
- `ensureNumbers()` (`student-number.js:78-90`) assigns numbers in separate transactions per student **before** `exportRows()` validation (`api.js:1666-1680`). If validation then fails (422), the students keep numbers even though no export file was produced.

## 4.6 Duplicate submissions and concurrency

- Application status changes: guarded by `UPDATE ... WHERE id = ? AND status = ?`; concurrency test exists (2026-12-27 report says 5/5, not re-run now).
- Quota row locking uses `SELECT ... FOR UPDATE` on PostgreSQL and conditional update; correct for reserve/consume. The release bug above is logic, not locking.
- Audit chain: serialised by `pg_advisory_xact_lock(731001)` (`store.js:62-90`); valid design.
- Counters: single-statement upsert (`store.js:46-52`), fixes earlier duplicate refs.
- Duplicate application creation: check-then-insert on passport, with DB unique constraint on `(passport_normalized, passport_country)`; a race produces a 500 (constraint) instead of a clean 409.
- Bulk upload: sequential, not atomic across rows; the response reports per-row results. Re-running the same file creates duplicate errors for existing passports (caught per row). Acceptable for its purpose.
- Public student request: duplicate email check restricted to `PENDING`/`ACCEPTED`; declined applicants can reapply. Fine.
- Login throttle: in-memory per process plus durable `users.failed_attempts`/`locked_until`. Correct.

## 4.7 Data loss during normal operations

- **Email log not persisted in a volume.** `outbox.log` is written under `/app/var/outbox.log` inside the API/worker container filesystem; only `/app/var/documents` is a volume (`compose.yaml` volume mount). Recreating the container discards the only record of sent emails.
- **Document encryption key and DB are independent.** Losing `secrets/storage.key` makes all files unreadable; it is included in `scripts/backup.js` but backups are manual only (no schedule, no off-host target).
- No deletion route for documents/notices/exports, so normal use does not lose files. Superseded documents keep old versions on disk.
- Log files in Docker use the default json-file driver with no size/rotation options in `compose.yaml`. Long-running growth is unbounded on the host.

## 4.8 Failed background jobs

- Outbox: claims in a transaction, attempts counted, retry with backoff, `FAILED` after 5; a worker crash while a row is `SENDING` leaves it in `SENDING` forever — there is no reaper for stale `SENDING`/`RUNNING` rows (code inspection of `server/jobs.js:23-60`). Live outbox had delivered rows with no queued or failed rows; the `jobs` table was empty.
- **Contract expiry automation does not run in the Docker worker path.** `startWorker().tick()` (`server/jobs.js:152-184`) calls `runOutbox()` and then claims `CONTRACT_SWEEP` jobs from the `jobs` table, but no code enqueues `CONTRACT_SWEEP` (search for `enqueue(` shows only its definition). `runMaintenance()` (`server/jobs.js:142-150`) is only called by `startInlineWorker()` in `server/index.js:202-218`, which requires `SYCU_INLINE_WORKER=1` (not set in compose). So expired agency contracts are not flipped to `EXPIRED` automatically and expiring-contract notices are not generated by the worker. Login still checks `contract_end` through `agencyOut().contractExpired` display, and sessionUser blocks agencies whose stored status is SUSPENDED/EXPIRED. Impact: an agency with an expired contract keeps `status = ACTIVE` and can still create and submit applications until someone edits it (no check on `contract_end` in submit; only status).
- Worker was not running when the assessment began (only db/api/web started by me). I did not start it to avoid unattended mutations. All outbox rows were already `SENT`.

## 4.9 Missing error handling, loading and error states

- Most pages use `ErrorState` and `Loading` from `src/components.jsx`. Exceptions: `Policy.jsx` swallows load failure into a toast and remains `Loading`; `StudentHome.jsx` shows form errors; `BulkApply.jsx` shows error banner.
- `src/portal.jsx` boot catches 401 only; other boot failures leave `booting=false` and `user=null` → login page, acceptable but silent.
- Notifications polling failures are swallowed (`catch { /* silent */ }`), acceptable.
- `server/index.js` logs 5xx with stack; slow (>=1 s) or failed requests logged. No request-level access log for normal 2xx requests.

## 4.10 Application crashes

- Startup waits for DB and exits non-zero if unreachable (Docker restarts `unless-stopped`).
- Top-level `await` in `server/index.js` means a rejected promise during startup terminates the process; acceptable for container restart.
- Synchronous `hashPassword` uses `crypto.scryptSync` in several routes (create user, change password, reset password). Login verification is async (`verifyPasswordAsync`), so login bursts do not block; user creation bursts could block the event loop briefly (scrypt N=16384 ≈ tens of ms each).
- `storeBuffer`, `readStored` are synchronous file I/O; documents up to 10 MiB are read/written on the event loop. Acceptable at small volume, risk under concurrent uploads.
- No unhandled promise rejection handlers beyond route try/catch; timers use `.catch` in inline worker and `tick` try/catch.

## 4.11 Resource consumption

- API memory: baseline low (Node + pg pool). Historical load run (2026-12-14) measured API peak ~117% CPU and 198 MiB RSS at 250 virtual users on the same Mac as the generator (`docs/PHASE2-REPORT.md`); not re-measured now. The `process` sample recorded in `var/load-*.json` shows RSS 1.2 MiB, which is clearly a wrong PID/measurement — do not use those fields.
- Node scrypt config `maxmem` 64 MiB per call; concurrent password hashing could allocate several tens of MiB.
- DB: the live database and document volume were small relative to available disk. Live counts and sizes are omitted.
- Log growth: stdout only, no rotation limits in compose. `outbox.log` grows in container.

## 4.12 Restart and recovery behaviour

- Every service uses `restart: unless-stopped`; DB has `pg_isready` healthcheck; API waits up to 60 s for DB then exits; Caddy waits for API healthy.
- Graceful shutdown: API closes HTTP server, then pool; force-exits after 8 s. In-flight requests get up to 8 s. Worker has no in-flight tracking; SIGTERM closes pool immediately; a claimed outbox row may remain `SENDING` (see 4.8).
- After a crash mid-transaction, PostgreSQL rolls back; no partial application status/event pairs.
- Migrations are manual; a deploy with new code against an old schema has no guard and will fail at query time.

## 4.13 Restart verified

I ran `docker compose up -d db api web` (worker excluded). All three became healthy; `GET http://127.0.0.1:5283/api/health` returned OK JSON with `database: "postgresql"`. `scripts/migrate.js --status` in the API container reported all 7 migrations applied. Docker printed a warning that the existing documents volume was not created by Compose and recommends `external: true`; Compose still used it. This mismatch can cause surprises on `docker compose down -v` or project renames.

## 4.14 Database migration consistency

- PostgreSQL: `migrations/001`–`007` applied; all files present; `schema_migrations` matches; no pending migration found.
- SQLite legacy file `var/sycuagent.db`: has `schema_migrations` up to version 6 only. Code `server/db.js` defines version 7 (`ALTER TABLE student_requests ADD COLUMN dob TEXT`, line 553-556). The next legacy start will apply it automatically. No conflict with PostgreSQL.
- `scripts/e2e-admissions.js` and migration 003 update old status strings in `applications`; live status breakdown shows only current statuses (verified).
- Migration 005 rebuilt quotas; it kept a malformed legacy country string (noted above).

## 4.15 File persistence

- Files survive container restarts through the named volume. They do not survive `docker compose down -v`, volume deletion, or loss of the storage key. Backups are manual. `secrets/storage.key` is a host file mounted as a Docker secret; it is gitignored.
- Verified alignment: every DB storage key existed on disk except the fake test rows; no orphan files.

## 4.16 Dependency and version compatibility

- `package.json` requires Node >= 22.5 for `node:sqlite`; Docker image uses `node:22-bookworm-slim`; host used Node v26.9.0 and npm 11.19.1. Build and tests passed on Node 26.
- `pg ^8.16.3` (lockfile installs 8.x), `react ^18.3.1`, `vite ^6.0.7` (lockfile 6.4.6), `playwright-core ^1.66.1`. No known peer conflicts; `npm ci` works in image build (image already built and running).
- No TypeScript, no lint script, no CI workflow files in the project.
- Legacy SQLite relies on `node:sqlite`, which is still marked experimental in Node 22 and prints no warning here; it is not used by the Docker stack.

## 4.17 Start command note

The stack was found stopped. I started only `db`, `api`, `web` and left them running healthy. The `worker` service remains stopped; start it before relying on email/outbox (after configuring a real email provider).
