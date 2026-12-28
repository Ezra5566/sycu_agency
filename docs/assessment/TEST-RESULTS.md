# 5. Testing and Verification

Assessment date: 2026-12-28. Historical assessment before stabilization; see `docs/release/` for final status. Nothing below is copied from the README as proof. Dated result files in `var/` are prior evidence and are labelled with their date.

## 5.1 What exists

| Suite / script | Command | What it covers | Environment |
| --- | --- | --- | --- |
| API workflow suite | `npm test` → `node --test server/tests/workflow.test.js` | 4 tests: bad credentials + anonymous 401; agency isolation and role escalation; full lifecycle draft → registered incl. upload, review, notices (uploaded PDF), payment reject/confirm, JW202, arrival, registration, export CSV, audit; age/banned country/duplicate passport/MIME/EICAR | Spawns real server on random port with a temporary SQLite data dir; no live data touched |
| PostgreSQL concurrency suite | `npm run test:pg` → `node --test server/tests/postgres.test.js` | 5 tests: last-seat race, repeat decision, double submission, audit hash chain over all rows, pool health | Requires `SYCU_API` + `DATABASE_URL`; **runs against the live stack and inserts applications, accepted document rows, and adjusts quotas**. Skips all 5 tests when env is not set. |
| Access verification | `npm run verify:access` | Login, first-login gate, role boundaries, cross-agency isolation | Writes a temporary user then deletes it; last result `var/access-verification.json` dated 2026-12-14 (20/20). Not run now. |
| E2E admissions | `npm run verify:admissions` | 79 checks across the full Spring 2027 flow, 2-stage JW202, bulk notices, templates, audit | Refuses unless `DATABASE_URL` contains `_test`/`-test` or `SYCU_E2E_ALLOW_LIVE=1`. Last result 2026-12-26: 79/79 (`var/e2e-admissions-results.json`). Not run now. |
| E2E dev | `npm run verify:e2e` | Legacy 50-step flow | Refuses when `SYCU_DEMO=0` (production configuration). Last result 2026-12-14: 50/50. **Stale**: uses removed statuses `PRE_ADMISSION_APPROVED`, `DOCUMENTS_PENDING`, `VISA_DOCUMENT_PENDING`, `COMPLETED` and old requirement code `passport`; would fail today. |
| Load test | `npm run load:test` | Mixed read/write virtual users | **Stale**: uses removed statuses and old requirement codes; also targets legacy intake code. Historical results exist from 2026-12-14. Do not run against live. |
| UI E2E | `npm run verify:ui` (`scripts/ui-e2e.mjs`) | 12 non-mutating Chromium checks: login hints, logins, navigation, profile view, preview modal, agency-only nav, form validation, mobile layout | Uses `playwright-core` + cached Chromium; last result 2026-12-27: 12/12. Not run now. |
| UI stability | `npm run verify:ui:stability` | 35 route/viewport checks for console errors, 5xx, empty view, NaN/undefined, overflow | Last result 2026-12-27: 35/35. Not run now. |
| Backup / restore | `npm run backup`, `npm run restore:check` | pg_dump + document tar + key + manifest; scratch DB restore + counts + decrypt sample | Last reported drill in `docs/PHASE2-REPORT.md` (2026-12-14). Not run now (creates a backup dir and scratch DB). |

No unit tests for `server/bulk.js`, `server/pdf.js`, `server/student-number.js`, `server/documents.js` in isolation. At assessment time, no typecheck, lint, or CI config existed.

## 5.2 Checks run for this assessment (2026-12-28)

### Build
```
npm run build
vite v6.4.6 building for production...
✓ 60 modules transformed.
✓ built in 616ms
exit 0
```
Result: **PASS**. Output bundle `dist/assets/index-Du9ln3F1.js` 441.36 kB (130.28 kB gzip), CSS 154.06 kB.

### Type checking
No TypeScript and no `typecheck` script. **Not available / not configured.**

### Existing functional test suite
```
npm test
✔ rejects bad credentials and anonymous requests
✔ denies cross-agency reads and role escalation
✔ runs the complete admission workflow from draft to registered
✔ enforces age eligibility, duplicate passports and upload validation
ℹ tests 4  pass 4  fail 0  cancelled 0  skipped 0
```
Result: **4 passed, 0 failed, 0 skipped**. It runs a real server process with a temp `SYCU_VAR_DIR` and SQLite; the live PostgreSQL data was untouched.

### PostgreSQL test suite
**Not run now.** It would insert applications, fake accepted documents, quotas and audit rows into the live database. No separate `_test` database was created because the task forbids changing existing databases and settings during assessment. Prior report (`docs/PHASE4-REPORT.md`, 2026-12-27) says 5/5 passed; I did not re-verify.

### Database migration status (live PostgreSQL)
Command: `docker compose exec -T api node scripts/migrate.js --status`
```
applied  001_init.sql
applied  002_export_mapping.sql
applied  003_admissions.sql
applied  004_major_years.sql
applied  005_capacity_by_country.sql
applied  006_student_self_service.sql
applied  007_student_request_dob.sql
```
Result: **all 7 applied, none pending**. 24 tables present. SQLite dev DB is at version 6 of 7 (migration 7 applies on next legacy start).

### Application start
Started only `db`, `api`, `web` with `docker compose up -d db api web` (worker left stopped to avoid background writes).
- The database, API, and web services all reached Docker health `healthy`.
- `GET http://127.0.0.1:5283/api/health` returned OK JSON with `database: "postgresql"` (live counts omitted).
Result: **starts successfully**; Caddy → API proxy works.

### Frontend ↔ backend communication
- Health request through Caddy (`:5283/api/health`) returned 200 JSON (verified).
- Build output served by container; previous UI runs (2026-12-27) logged in and used APIs in Chromium. I did **not** open a browser or re-run UI tests in this assessment.
- Not verified now: live login through the UI, document preview, form submissions.

### Background workers
- Worker container was **not running** when the stack was found, and I did not start it.
- Read-only DB evidence: the outbox had delivered rows, with no queued or failed rows; the jobs table was empty. This shows outbox rows were delivered previously (to the log provider), not that the worker is currently healthy.
- Code inspection found the periodic contract sweep is not scheduled in the Docker worker path (see STABILITY 4.8).
- Result: **not verified in execution**; one functional gap identified by inspection.

### End-to-end coverage of critical workflows
- The SQLite workflow test covers one complete lifecycle with uploaded PDFs, payment reject/confirm, JW202, arrival, registration, export.
- The 2026-12-26 admissions E2E result file covers the brochure rules (country policy, age, photo size, validity dates, 2-stage JW202, bulk notices, templates) but was not re-run and is not automated in CI.
- **Not covered by any test:** password reset, MFA login flow, student self-application + staff acceptance + student portal, bulk CSV/XLSX upload endpoint, generated (non-uploaded) notice PDFs, worker outbox/webhook delivery, contract expiry, backup content drift, concurrent `POST /applications` duplicate passport, quota release on decline after admission.

## 5.3 Verification status summary

| Statement | Status |
| --- | --- |
| Frontend builds | Verified through execution (2026-12-28) |
| SQLite API workflow suite passes 4/4 | Verified through execution (2026-12-28) |
| Live stack starts and API health works via Caddy | Verified through execution (2026-12-28) |
| Migrations 001–007 applied | Verified through execution (2026-12-28) |
| Live DB consistency and settings flags | Verified through read-only queries (2026-12-28); live counts and values omitted |
| Login, roles, isolation, full lifecycle on PostgreSQL | Confirmed by code inspection + prior dated result files (Dec 14–27), not re-executed |
| UI pages render without console errors/overflow | Prior dated result file (2026-12-27), not re-executed |
| Load figures (p95 186 ms at 100 users) | Prior dated result (2026-12-14), generator co-located; not re-measured |
| Email delivery, password reset | Broken by code inspection + live config |
| Generated PDFs identical to originals | Not true; code inspection + missing source files |
| Worker behaviour | Not verified in execution; gap found by inspection |
