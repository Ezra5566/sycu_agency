# Phase 1B report — access, architecture and functional verification

Date: 2026-12-14. Environment: development machine, repository `SYCUAGENT`.

> **Superseded in part by Phase 2.** The architecture sections describe the SQLite
> single-process system as it was in Phase 1B. PostgreSQL, the worker service, Docker
> and the corrected export mapping are described in `docs/PHASE2-REPORT.md` and
> `docs/ARCHITECTURE.md`.

## A. Development access

Three development accounts were created with `scripts/dev-accounts.js` in the isolated development database (`var/sycuagent.db`). Each password is random, 18 characters, and was verified by a real sign-in. The script refuses to run when `SYCU_DEMO=0`.

| Role | Email | Agency scope | Verified |
| --- | --- | --- | --- |
| ADMIN | `admin.dev@sycu.edu.cn` | none | Sign-in, dashboard, agencies, accounts, settings, audit |
| MANAGEMENT | `management.dev@sycu.edu.cn` | none | Sign-in, dashboard, capacity, review, notices, export |
| AGENCY | `agency.dev@northline.edu` | Northline Education Group (`SYCU-AG-001`) | Sign-in, dashboard, own applications only |

- Frontend: `http://localhost:5183` (Vite, proxy to the API)
- Backend: `http://localhost:5190` (`/api/health`, `/api/*`), also serves the built portal at `/`
- Passwords are stored in `var/dev-accounts.json` (mode 0600) and were delivered in the chat message. They are not repeated here.
- Accounts are marked `must_change_password = 0` so they can be used immediately. The forced-change mechanism was verified separately with a throwaway account: login succeeded, every other endpoint returned `403 password_change_required`, the password change succeeded, and the dashboard returned `200`. The throwaway account was deleted.
- Both API and Vite are running now. `npm run dev:accounts` recreates or resets the three accounts with new random passwords.

## B. Architecture facts

See `docs/ARCHITECTURE.md` for the diagram and the 14 questions. Headlines:

- SQLite (`node:sqlite`, WAL), file `var/sycuagent.db`.
- Node API on 127.0.0.1:5190; Vite on 5183; production API serves `dist/`.
- No Docker image, no compose file, no running Docker daemon. No reverse proxy, no TLS, no external services.
- Documents and notices: AES-256-GCM under `var/documents`, key `var/storage.key`.
- Background work: outbox worker (100 rows / 5 s) and hourly contract sweep inside the API process.
- Backup/restore: database + documents + key; a full restore was rehearsed this phase and served a login and a PDF.

## C. Infrastructure alignment

Full assessment in `docs/PLATFORM-COMPARISON.md`.

- SYCUMAIN V2 runs PostgreSQL 16 + FastAPI + Next.js in Docker Compose (ports 5435/8001/3101, own volumes).
- This system runs SQLite + Node + React without containers.
- PostgreSQL migration is feasible but touches **225 data-access call sites** and requires an async data layer. It was not started: the Docker daemon is off, and a half-ported data layer would break a working system. A staged plan, type mapping, compose proposal and rollback path are documented.
- No SYCUMAIN container, network, volume, database or environment variable was used, started, stopped or changed.

## D. Data structure and migration mapping

- 20 tables; passport identity is business-unique, UUID is the technical key.
- SYCUMAIN student import contract inspected: `POST /api/v1/students/import`, required columns `student_id`, `first_name`, `last_name`, `email`; template adds `preferred_name`, `date_of_birth`, `gender`, `nationality`, `phone`, emergency contacts; matching is by student number, not passport.
- **The current export is not importable.** It lacks `student_id`, uses the Agency System's headers and carries passport data SYCUMAIN does not read. This is documented with a recommended fix: add an assignable student number at export time, then map the template exactly.
- No SYCUMAIN schema was copied and there is no runtime dependency.

## E. UI functional matrix

`docs/UI-MATRIX.md` lists every screen and control with what it does, its endpoint, whether it persists, permissions, validation, states and whether it was executed or only inspected. Nothing is marked functional because a page rendered.

## F. End-to-end results (real, this phase)

`scripts/verify-access.js` — **20/20 passed**:
health; temporary-password login; blocked endpoints before change; password change; access after change; three role logins; three dashboards; admin agency list; agency sees only its own organisation; agency cannot edit its contract; agency cannot change settings; management cannot create agencies; management cannot list accounts; agency list scoped to 4 own applications; foreign application 404; foreign documents 404.

`scripts/e2e-dev.js` — **51/51 passed**, using the three development accounts:
admin creates agency + account → new account forced through password change → contract update → suspend (login blocked with 403) → reactivate (login 200) → capacity create and change → agency draft → submit → review → information request → agency amendment → resubmit → pre-admission approval (quota available 9) → pre-admission PDF (5,850 bytes, agency download) → upload → staff rejection with reason → replacement v2 accepted → remaining documents → send for review → accept all → accept documents → admission approval → admission notice → visa-support upload → completed → agency downloads visa document → 5 accepted documents and 3 notices visible → export preview, generate (569-byte CSV), download → 13 named audit records present, hash chain present → database status `COMPLETED`.

`npm test` — **5/5 passed** (workflow, authorization, documents, capacity, audit).

Admin configuration endpoints also executed: settings update (with reason), major create/update, intake update, staff account create, staff disable, notification read and read-all — all 200.

## G. Load test results

Method: `scripts/load-test.js` against a separate server (`PORT=5192`, `SYCU_VAR_DIR=/tmp/sycu-load`, own database) with 30 prepared applications, stage-2 documents, and mixed traffic: dashboards, searches, detail, notifications, capacity, audit, create+submit, uploads, document reviews, transitions, PDF notices, exports, logins. Rate limiting was disabled only on this test process (`SYCU_LOAD_TEST=1`); each virtual user carried its own `X-Forwarded-For`, with `SYCU_TRUST_PROXY=1`.

| Run | Requests | Throughput | p50 | p95 | p99 | Max | Server/network errors |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 100 users, 300 ms think, 45 s | 13,070 | 287.6/s | 27 ms | 126 ms | 330 ms | 2,055 ms | 0 / 0 |
| 100 users, 300 ms think, 30 s | 8,452 | 277.9/s | 41 ms | 120 ms | 233 ms | 1,338 ms | 0 / 0 |
| 250 users, 800 ms think, 30 s | 8,945 | 287.1/s | 28 ms | 101 ms | 233 ms | 970 ms | 0 / 0 |
| 100 users, no think time, 45 s | 23,084 | 510.1/s | 183 ms | 270 ms | 411 ms | 8,328 ms | 0 / 0 |
| 250 users, no think time, 30 s | 12,216 | 399.9/s | 7 ms | 322 ms | 440 ms | 26,614 ms | 0 server; client connection failures |

Observed resources: CPU 95–99% of one core, RSS peak 157 MB at ~290 requests/s. Client errors were 409 responses from deliberately impossible transitions (`UNDER_REVIEW` on an already reviewed application) — correct behaviour, not failures. The no-think-time 250-user run exhausted the local TCP accept backlog (`kern.ipc.somaxconn = 128`) and produced client-side connection errors with zero server errors; with realistic pacing (800 ms) 250 users completed with 0 errors.

Storage during the runs: `/tmp/sycu-load` 37 MB, documents 21 MB, 5,224 encrypted files; 3,444 applications, 12,652 audit rows. WAL stayed bounded. Outbox backlog reached 243 queued before the worker was tuned; the batch is now 100 rows every 5 seconds.

Bottlenecks found and fixed: runaway outbox backlog (larger, faster batches); synchronous scrypt blocking the event loop on login bursts (now asynchronous); `X-Forwarded-For` trusted from any client (now requires `SYCU_TRUST_PROXY=1`); staff could not reject a document while other documents were still pending (transition added).

Still open: one Node process is CPU-bound at about 290–500 requests/s. The 100-user target passes with realistic pacing, but growth needs process clustering or a faster HTTP path, and the database port for real concurrency.

## H. Issues and recommendations

1. **Export compatibility is unproven and currently failing** (`student_id` missing). Decide the student-number policy before production.
2. **PostgreSQL port** — staged plan ready; needs 8–12 days including tests and restore drill.
3. **Containers** — compose proposal exists in the comparison document; cannot be built here because Docker is not running.
4. **No process supervisor, TLS or reverse proxy** in this environment.
5. **No degraded mode** if the database cannot be opened; the process exits.
6. **MFA is optional**, not enforced for privileged staff.
7. **Notice PDFs are Latin-only.**
8. **Email is a file outbox**, no provider.
9. **French, Arabic and Russian** select and set RTL but fall back to English.
10. **Demo data and QA records share the development database** (6 agencies, 10 applications after testing). Production must start empty with `SYCU_DEMO=0`.

## Phase completion

Access (A): met — three verified accounts, URLs provided. Architecture (B): met with measured facts. Alignment (C): assessed, migration not performed. Data mapping (D): inspected; export compatibility gap identified with evidence. UI matrix (E): delivered; executed operations distinguished from inspected ones. E2E (F): met for the listed flows. Load (G): measured at 100 and 250 users; identified bottleneck fixed, CPU ceiling documented. Deliverables (H): this document plus three companions.
