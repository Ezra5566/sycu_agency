# 11. Recommended Immediate Action Plan

Goal: make the system usable by real users within a few days. Focus on the P0/P1 blockers in `ISSUE-REGISTER.md`. No architecture rewrite. No new features.

## Day 1 — Essential functionality and critical stability

1. **C-01 Remove exposed development credentials (1 h).**
   - Set `SYCU_LOGIN_HINTS=0` in the production `.env`.
   - Remove the `./var/dev-accounts.json:/app/var/dev-accounts.json:ro` mount from the production compose file.
   - Change `compose.yaml` API env default from `SYCU_DEMO:-1` to `SYCU_DEMO:-0`.
   - Rotate passwords for all accounts listed in `var/dev-accounts.json` (or disable those accounts).
   - Rebuild/recreate `api` and `web`, verify `/api/meta` returns `demoAccounts: null`.

2. **C-05 Put TLS in front (2-4 h, needs domain/certificate).**
   - Terminate HTTPS with Caddy automatic certificates or the institution's reverse proxy.
   - Set `SYCU_SECURE=1`; keep `SYCU_TRUST_PROXY=1` only behind the proxy.
   - Confirm cookies/headers and that port 5283 is not reachable from untrusted networks.

3. **C-06 Configure the payment account (30 min + institution data).**
   - Admin → Admissions setup → Payment account: enter verified beneficiary, bank, branch, account number, SWIFT, reference instructions; tick "verified"; save with a reason.
   - Run one application-fee request test in an isolated test database (or after backup) and confirm the 409 disappears.

4. **C-04 Fix the quota release bug (2-3 h).**
   - In `server/workflow.js`, release a seat only when the application still holds a reservation (from-status strictly before `ADMISSION_APPROVED`), never on decline after `ADMISSION_APPROVED`.
   - Add a regression test: reach `PROVINCIAL_REVIEW`, reject, then assert `quotas.reserved` unchanged and `consumed` unchanged.
   - Check live quota rows for any already-corrupted `reserved` values and correct with an audit note.

5. **C-02 Real email delivery and password reset (4-6 h, needs provider).**
   - Pick one provider: webhook endpoint or install an SMTP library and add an `smtp` branch in `server/jobs.js` `deliver()`.
   - Add `queueEmail` with the reset link in `POST /auth/forgot-password`; include the full URL built from a configured base URL setting.
   - Start the `worker` service; send one real test email for student acceptance and one for password reset; verify receipt.
   - Persist `outbox.log` or drop the log provider in production.

6. **C-03 Decide the notice policy today (1-2 days total; start Day 1).**
   - Get the two original official notice PDFs from the user.
   - Until the exact builders exist and are visually compared, disable or clearly label "Generate from template"; use the "Upload signed file" path for real students so no non-official PDF is sent.

### Day 1 exit check
- Login page shows no demo accounts; `/api/meta` has `demoAccounts: null`.
- HTTPS works; HTTP redirects or is closed.
- Payment account configured; payment request returns 200 in a test flow.
- Quota regression test passes; `npm test` 4/4 (or more).
- Reset email and acceptance email received by a real inbox.

## Day 2 — Integration problems, reliability fixes, verification

1. **H-01 Fix upload size transport (4-8 h).**
   - Either add multipart/binary upload for documents (preferred) or raise `SYCU_MAX_BODY` to at least 140 MiB and return a clean 413 without destroying the socket.
   - Test one >20 MB video upload end to end; test 100 MB acceptance limit.
2. **H-02 Clean live data (2-4 h, after backup).**
   - Backup first with `node scripts/backup.js`.
   - Remove or ignore fake `test-` accepted document rows and QA/E2E agencies, applications, and the QA major (with audit record), or mark them clearly and exclude from counts.
   - Mark the legacy `SYCU-B-*` majors INACTIVE and close legacy intakes unless the institution actively uses them. Keep `2027-SPRING` CLOSED.
   - Add a guard to `postgres.test.js` so it refuses to run unless the database name contains `_test`/`-test` (mirror `e2e-admissions.js`).
3. **H-03 Worker maintenance (3-4 h).**
   - In `startWorker.tick()`, run `contractSweep()` under the advisory lock once per hour (or enqueue a recurring `CONTRACT_SWEEP` job at startup).
   - Add a stale-row reaper for `outbox` rows stuck in `SENDING` older than a few minutes and `jobs` rows stuck in `RUNNING`.
   - Check `contract_end` in `submitApplication` (server) as a second guard.
   - Start `worker`; verify outbox cycle in logs; create a test agency with a past contract end in a test database and confirm it becomes `EXPIRED`.
4. **H-05 Left join for payments list (30 min).**
   - `server/admissions.js` `GET /payments`: `LEFT JOIN agencies`; test with a student self-application.
5. **H-08 Transactions around notices/payments (4-6 h).**
   - Wrap notice issue + transition, payment request + transition, and payment confirm/reject writes in `tx()`; check `changes === 1` on guarded updates.
6. **H-07 Repair or retire stale test scripts (half day).**
   - Create a test PostgreSQL database + compose override. Update `e2e-dev.js` and `load-test.js` to current statuses/requirements, or delete them and keep `e2e-admissions.js` as the single PG E2E.
   - Run `test:pg` and `e2e-admissions.js` against the test database only.
7. **H-04 Backup schedule (4-6 h).**
   - Add a scheduled job (host cron or compose sidecar) running `node scripts/backup.js` daily; copy backups to a second disk/location; restrict permissions; run `restore-check.js` and record the result.
   - Rehearse a full restore into a fresh stack (new volumes) and document the steps.

### Day 2 exit check
- Video upload works; 413 messages are clean.
- Live DB has no test artifacts; only 5 brochure majors and the intended intake(s) are usable.
- Worker runs outbox and maintenance; contract expiry verified in a test DB.
- PG E2E passes on a test database; backup + restore drill recorded.

## Day 3 — Regression testing and final verification

1. **C-03 Finish exact notice builders (if not done Day 1-2).**
   - Use original PDF pages as background; overlay only student/programme/fee/date fields; embed a Unicode font subset for any Chinese labels that must be added.
   - Render both generated notices to PNG and compare with originals (pixel diff / side-by-side) for two sample students (1-year and 4.5-year majors).
   - Remove the "Generated from the official template" footer and any non-official text.
2. **H-06 Session hardening (if time).**
   - Move session to an HttpOnly/Secure/SameSite cookie behind TLS (keeping CSRF header check), or at minimum confirm CSP and document the bearer-token design. Decide and document whether staff MFA is mandatory.
3. **Full regression on a copy of production-like data.**
   - Run `npm run build`, `npm test`, PG `test:pg` on `_test` DB, `e2e-admissions.js` on `_test` DB, `verify:access`, `verify:ui`, `verify:ui:stability` against the staging stack.
   - Run a full manual workflow in the browser: student self-request → staff accept → student profile → documents → pre-admission → payment proof → confirm → formal admission → admission notice → provincial → JW202 (2 stages for 4.5-year) → arrival → registration → export CSV.
   - Verify password reset, email delivery, and viewing of an old accepted document from backup data.
4. **Operational handover.**
   - Update `.env`/runbook: TLS, `SYCU_SECURE=1`, `SYCU_DEMO=0`, `SYCU_LOGIN_HINTS=0`, email provider, backup cron, restore steps, migration command, health checks.
   - Update README/ARCHITECTURE to match current roles/statuses (L-02).
   - Confirm the `worker` container is running and monitored.
5. **Go / no-go checklist.**
   - [ ] No demo credentials visible; dev accounts rotated/disabled.
   - [ ] HTTPS only; `SYCU_SECURE=1`.
   - [ ] Real email delivery tested; password reset tested.
   - [ ] Payment account configured by the institution.
   - [ ] Quota release fixed + regression test.
   - [ ] Official notice PDFs identical to originals (or upload-only enforced).
   - [ ] Video/document upload within limits works.
   - [ ] Live DB clean of test artifacts; only intended majors/intakes active.
   - [ ] Worker running; outbox and maintenance work.
   - [ ] Backup schedule + restore drill done.
   - [ ] PG E2E passes on test DB; browser checks pass on staging.

## After initial release — nonessential improvements

- Fix dashboard counters (M-02), export number ordering (M-03), document lifecycle atomicity/orphan cleanup (M-04).
- Per-route rate limits and CAPTCHA on the public form (M-05); constraint-error mapping (M-06); global error boundary (M-07).
- Add pagination to student requests/bulk picker and batch list queries (M-08); real audit verification function (M-09).
- Log rotation, access logs and basic metrics/alerting (L-01).
- Complete French/Arabic/Russian coverage or label beta (L-05); per-user notification read state (L-06).
- Retire the SQLite legacy stack and `catalogue.js` after migration is accepted (L-03).
- Add CI (build + tests) and optionally TypeScript/ESLint where it pays off (L-10).

## Scheduling notes

- Days assume one engineer with shell access to the host. Items needing external input: original notice PDFs (C-03), TLS certificate/domain (C-05), verified bank account (C-06), email provider credentials (C-02), backup storage target (H-04). Ask for these on Day 1 morning.
- Do not run `test:pg`, `e2e-dev.js`, `load-test.js`, or `e2e-admissions.js` against the live database. Create a dedicated `_test` PostgreSQL database first.
