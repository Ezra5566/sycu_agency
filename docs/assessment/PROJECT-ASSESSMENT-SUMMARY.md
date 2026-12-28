# SYCU Agency Admissions System — Assessment Summary

Date: 2026-12-28
Status: historical assessment before the controlled stabilization. See `docs/release/` for final release status.
Project root: `SYCUAGENT`
Version: 2.1.0. Git at assessment: single commit `52e6888` on `main`.
Scope: assessment only. No application code, schema or live data was modified. Deliverables are these 8 files in `docs/assessment/`. The only operational actions were `npm run build` (regenerates gitignored `dist/`), `npm test` (isolated temp SQLite data), and starting the existing Docker services `db`, `api`, `web` (worker left stopped). The Docker stack was stopped when the assessment began.

## Bottom line

**Project status: Requires essential fixes.** The core codebase is real and substantial: a working React + Node + PostgreSQL admissions portal with role separation, a 23-state workflow, document encryption, country quotas, manual payments, JW202 stages, exports, audit hash chain, and tests. It is not a mock. However, several production blockers are open: exposed development login credentials on the live sign-in page, no TLS, no real email delivery (and password reset is non-functional in production), payment requests blocked by an unconfigured account, generated notices not matching the official templates, a capacity accounting bug on decline after admission, a required 100 MB video upload that the server rejects, stale/unverified background maintenance, and test pollution in the live database. None of these needs an architectural rewrite. The plan in `IMMEDIATE-ACTION-PLAN.md` fits three working days plus external inputs.

## What was verified by execution (2026-12-28)

- `npm run build` — PASS, 60 modules, 616 ms, Vite 6.4.6.
- `npm test` — 4 passed, 0 failed, 0 skipped (SQLite temp database; tests: rejects bad credentials and anonymous requests; denies cross-agency reads and role escalation; runs the complete admission workflow from draft to registered; enforces age eligibility, duplicate passports and upload validation).
- Docker stack start (`db`, `api`, `web`): all healthy; `GET http://127.0.0.1:5283/api/health` returned OK JSON with `database: "postgresql"`. Live counts are omitted.
- Migrations: 001–007 all applied, none pending; 24 tables.
- Read-only live DB checks found test artifacts, legacy reference data, and an unconfigured payment account. Exact counts and status breakdowns are omitted from this repository.
- Storage checks found accepted document rows whose files were missing (test fixtures) and no orphan files. Exact counts are omitted.
- Configuration flags: production hardening flags were not all set. Specific live flag values are omitted from this repository.
- Invariants: 0 quota violations, 0 duplicate application refs, 0 missing major/intake references, 0 active duplicate passports, 0 orphan documents.

## What is confirmed only by inspection or dated prior runs

- Role login/isolation and PostgreSQL concurrency: prior result files (`var/access-verification.json` 20/20 on 2026-12-14; PHASE4 reports `postgres.test.js` 5/5 on 2026-12-27). Not re-run to avoid mutating live data.
- UI rendering and navigation: prior results 12/12 (`var/ui-e2e-results.json`, 2026-12-27) and 35/35 (`var/ui-stability-results.json`, 2026-12-27). No browser was opened for this assessment.
- Admissions E2E: 79/79 in `var/e2e-admissions-results.json` (2026-12-26), against a script that now refuses the shared DB. Not re-run.
- Load figures: 2026-12-14, single Mac with generator co-located — 100 users/300 ms: 274 rps, p95 186 ms, 0 errors; 250 users/800 ms: 274 rps, p95 305 ms, 0 errors; 250 users/0 ms: 79–92% network errors (generator overload). `scripts/load-test.js` is now stale and should not be trusted to run.
- Worker operation: not executed. Worker was stopped; outbox shows all rows sent earlier. Code shows the periodic contract sweep is not scheduled in the Docker worker path.

## Architecture in one paragraph

React 18 SPA (hash routing, localStorage bearer token, en/zh + partial fr/ar/ru) built by Vite and served by Caddy (`:5283`), which proxies `/api/*` to a Node 22 HTTP API (`server/api.js` + `server/admissions.js`, routes matched by regex, `server/workflow.js` holds the state machine). Data access goes through `server/sql.js` (PostgreSQL pool in Docker, SQLite legacy on host). A separate Node worker (`server/worker.js` → `server/jobs.js`) drains an `outbox` table and a `jobs` table using `FOR UPDATE SKIP LOCKED`. PostgreSQL 16.9 runs in `sycu-agency-db` on loopback 5440. Files (documents, notices, templates, exports, payment proofs) are AES-256-GCM encrypted with `secrets/storage.key` into the `sycu-agency-documents` volume. Detail: `PROJECT-STRUCTURE.md`, `DATABASE-OVERVIEW.md`.

## Current state of each area

- **Authentication/accounts:** working; MFA optional and not enforced; bearer token in localStorage; dead cookie code; no TLS.
- **Agencies and staff:** working end to end (create, contract, suspend, users, capacity, templates, audit, exports).
- **Applications/documents/state machine:** working and tested; two transactional/accounting defects (quota release bug C-04; multi-step notice/payment writes H-08) and one upload limit bug (H-01).
- **Payments:** full code path exists and passed E2E when configured; live account is unconfigured (C-06); direct-student payments hidden by inner join (H-05).
- **Student self-service:** implemented (public request → staff accept → STUDENT account → profile → application), 0 live rows, not exercised in current tests; depends on broken email.
- **Notices/JW202:** upload path works; generated Pre-Admission/Admission PDFs are not the official documents (C-03); JW202 is upload-only.
- **Email/notifications:** in-app notifications work; email does not deliver meaningfully (`log` provider) and password reset sends nothing.
- **Background work:** outbox code sound; worker not running at assessment start; contract-expiry automation not triggered in Docker path.
- **Database:** schema consistent, migrations applied, audit append-only with hash chain; live DB polluted with test artifacts; legacy majors and open legacy intakes remained; fees lacked entries for them.
- **Tests/tooling:** build + 4 SQLite tests pass; PG test writes to live DB (no guard); `e2e-dev.js` and `load-test.js` are stale; no typecheck/lint/CI.
- **Backups:** scripts exist (dump, documents tar, key, manifest, restore-check) but are manual, local-only, and the key is stored with the backup; last drill Dec 14.

## Essential blockers before real users (must fix)

1. **C-01** Development login hints were exposed in the live configuration (dev-accounts mount, `/meta` returned credentials). Remove and rotate.
2. **C-02** Email is not delivered and password reset queues no email in production (`SYCU_DEMO=0`). Configure a provider and add reset mail.
3. **C-03** Official notice PDFs are not identical to the originals; use upload-only or rebuild from original PDFs; source originals are still missing (`var/official-templates/README.txt`).
4. **C-04** Quota release bug on decline/withdrawal after `ADMISSION_APPROVED` corrupts reservations.
5. **C-05** No TLS; bearer tokens in cleartext.
6. **C-06** Payment account not configured in live settings; every payment request fails 409.

## High-priority before real users (Day 1–2)

- **H-01** 100 MB video requirement vs 16 MiB JSON body limit (~12 MB file) — upload fails.
- **H-02** Live DB test artifacts (fake accepted documents, QA/E2E agencies and major) and legacy majors/intakes active.
- **H-03** Worker maintenance/contract sweep not scheduled; stale `SENDING` rows after crash.
- **H-04** Manual local-only backups; rehearse restore.
- **H-05** `GET /payments` drops direct student payments.
- **H-06** Session/MFA hardening decision (cookie vs bearer; staff MFA).
- **H-07** Stale test scripts; `postgres.test.js` needs a DB-name guard / isolated test DB.
- **H-08** Wrap multi-step notice/payment writes in transactions.

## Known limitations (accepted or lower priority)

- Extra languages (fr/ar/ru) have 150 of 1188 keys; English fallback; Arabic RTL.
- No delete/archive for applications or files; no off-host retention policy; retention is indefinite.
- Legacy SQLite stack and 30-programme `catalogue.js` remain; dev SQLite DB at schema 6/7.
- No log rotation configured; container-local outbox log lost on recreate.
- PDF writer is Latin-only even apart from the template mismatch.
- Staff notifications share read state; lists capped at 50/100/300; applications list has N+1 queries.
- Exports assign student numbers before validation; agency ref uses COUNT+1.
- `verifyAuditChain()` does not verify; no CI.

## Confidence and open questions

Confidence: **high** for code behaviour, configuration flags, live database contents, storage alignment, build and SQLite test results (all directly inspected or executed). **Medium** for PG concurrency/UI/load claims (based on dated result files not re-run). **Not verified**: worker execution, real email delivery, browser flows today, backup/restore today, TLS behaviour (none exists).

Open questions for the owner:
1. Where are the two original notice PDFs? They are required for C-03.
2. Which intake(s) and majors should be active in production? Should the legacy `SYCU-B-*` majors and legacy intakes be closed or set inactive?
3. Which email provider/credentials and sender address should be used? Is SMTP available or only HTTPS webhook?
4. What is the verified institutional payment account, and which fees apply to the four 4.5-year `CHINESE-*` undergraduate majors (currently they fall back to `UNDERGRADUATE`)?
5. Where should backups be stored off-host, and who owns the storage key?
6. Is staff MFA mandatory, and should sessions use HttpOnly cookies behind TLS?
7. Is the final student number format (`SYCU-{year}-{seq:6}`, scope intake) confirmed by the registrar?
8. Are the existing applications and demo-like drafts in the operational database real data to keep, or development data to remove before go-live?

## Deliverables index (`docs/assessment/`)

- `PROJECT-STRUCTURE.md` — directory structure, stack, components, diagram.
- `FUNCTIONALITY-STATUS.md` — module-by-module status table.
- `STABILITY-ASSESSMENT.md` — end-to-end workflow trace, reliability issues with paths.
- `TEST-RESULTS.md` — what was run now, prior evidence, coverage gaps.
- `DATABASE-OVERVIEW.md` — schema, relationships, migrations, lifecycle, integrity.
- `ISSUE-REGISTER.md` — prioritised issues with evidence, impact, fixes, effort.
- `IMMEDIATE-ACTION-PLAN.md` — Day 1 / Day 2 / Day 3 / after release.
- `PROJECT-ASSESSMENT-SUMMARY.md` — this document.
