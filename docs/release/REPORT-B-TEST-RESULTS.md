# Report B — Test Results

Final audit: 2026-12-28. The release candidate is on branch `release/production-candidate`.

All checks below ran against the current tree. Operational data was not used. PostgreSQL checks ran on an isolated Compose project (`sycu-agency-audit`, database `sycu_agency_audit_test`, port 5442, web port 5285) with a separate host document directory. The existing operational stack stayed healthy and its data was not changed.

## Passed

| Check | Command / method | Result |
| --- | --- | --- |
| Unit and API tests (SQLite, temporary data folders) | `npm test` | 9/9 passed, exit 0 |
| Production build | `npm run build` | Passed, 60 modules |
| PostgreSQL concurrency and upload tests | `node --test server/tests/postgres.test.js` against isolated stack | 6/6 passed, exit 0 |
| Admissions end-to-end | `node scripts/e2e-admissions.js` against isolated stack | 79/79 checks passed, exit 0 |
| Compose config, base | `docker compose --env-file ... config -q` | Valid |
| Compose config, production + `agency-lv` overlay | `docker compose -f compose.yaml -f compose.prod.yaml -f compose.agency-lv.yaml --env-file .env.production.example config -q` with a test storage path | Valid |
| Compose config, production without overlay | `docker compose -f compose.yaml -f compose.prod.yaml --env-file .env.production.example config -q` | Valid |
| Caddy config, base and production | `caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile` in `caddy:2.9-alpine` | Both valid |
| Clean first-use initializer, first run | `init` service on an empty `sycu_agency_clean` database | Passed; 1 admin, 5 majors, 1 intake, 15 requirements, 0 business records |
| Clean first-use initializer, second run | Same init service again | Passed; created lists empty, counts unchanged |
| Initializer guard on populated database | `node scripts/init-instance.js` on populated `sycu_agency_audit_test` | Refused with exit 2 |
| Clean-instance administrator gate | Local API against `sycu_agency_clean` | Demo accounts null; login forces password change; before change API returns 403 `password_change_required`; after change API returns 200 |
| Clean-instance payment account | `GET /api/admissions/config` on clean instance | `paymentAccount.configured: false`; payment request on test DB returns 409 `payment_account_missing` |
| Notice generation without file | `POST /api/applications/:id/notices` with no file | 409 `official_template_required` |
| 100 MiB video upload and download through Caddy | Raw upload `09_SELF_INTRO_VIDEO`, 104,857,600 bytes (100 MiB) | HTTP 200; download size and SHA-256 matched |
| Video after service restart | Restart `api`, `web`, `worker`; download again | HTTP 200; 104,857,600 bytes; SHA-256 matched |
| Worker startup and restart on PostgreSQL | Inserted an active agency with expired contract; restarted `worker` twice | Logs show `Worker started` and `Maintenance sweep finished`; agency became `EXPIRED`; one notification; no duplicate after second restart |
| Browser interaction with changed screens | Headless Chrome against `http://127.0.0.1:5285` | 4/4 checks passed: reset-token screen editable; forgot-password screen reachable; agency document upload through raw route; staff notice upload screen with no "Generate from template" button |
| Backup runs with retention and off-site copy | `bash scripts/run-backup.sh` three times with `SYCU_BACKUP_KEEP=2` and a temp off-site folder | 3 runs exit 0; 2 kept locally; 3 copies off-site; manifest `documentsSource: host-directory`; 118 MB document archive |
| Restore drill | `node scripts/restore-check.js <backup-dir>` | `ok: true`; counts matched manifest; 5 documents decrypted; `problems: []` |
| Full restore and document open | Restored dump into scratch database and extracted documents; started API; downloaded the 100 MiB video as the test agency | HTTP 200; SHA-256 matched the original video |
| Operational stack and backup untouched | Read-only checks after cleanup | Containers healthy; operational data unchanged; existing operational backup still present |

## Tests that cover the fixed defects

- Quota release: `declining after initial acceptance releases the reserved seat once` (unit), plus the PostgreSQL last-seat race test.
- Upload limit: `binary document upload works and oversized JSON is refused cleanly` (unit), PostgreSQL 18 MiB test, and the 100 MiB audit upload/download/restart test.
- Worker scheduling and reaper: `worker sweeps expired agency contracts and notifies once`; `outbox delivers once through the webhook and stale SENDING rows are reaped` (unit), plus PostgreSQL worker restart check.
- Password recovery: `production mode hides demo hints and sends a real reset link by email` (production mode, no demo accounts, no token in API response, link in queued email, password changed, old password fails, token cannot be reused).
- Payment, document versioning, notice upload and full workflow: admissions E2E, 79 checks.
- Browser changed screens: headless Chrome checks against isolated stack, 4/4.
- Backup and restore: host-directory archive, retention, off-site copy, restore-check and full restore with 100 MiB document download.

## Failed

None in the checks that ran. Failures found during earlier verification and fixed before this run: the PostgreSQL reaper type error, the dedicated worker process exit, and the login reset-token state bug found in browser testing. The login bug was fixed in `src/app/Login.jsx` and the browser checks were rerun.

## Not run or blocked

| Item | Status | Reason |
| --- | --- | --- |
| GitHub Actions on the release candidate | Runs on push | The workflow runs on GitHub-hosted runners for pushes to `release/production-candidate`. See the Actions run for the current commit and job results. |
| Real SMTP or webhook email delivery | Not run | No real credentials. The webhook path was tested against a local HTTP server earlier; SMTP is loaded with nodemailer but not tested against a real mail server. The admin-provided account is China-based and may not deliver outside China. |
| Live TLS certificate and public access | Blocked | No server access and no real domain. Caddy configs were validated only. |
| External access from outside mainland China | Blocked | No public host or network path available here. |
| Real `agency-lv` mount | Blocked | The school volume is not accessible here. The overlay was tested with a host directory at `/tmp/sycu-audit-documents`. |
| systemd backup timer installation | Not run | Units are in `deploy/systemd/`; they were not installed on the server. |
| School server deployment | Not run | No server access; deployment steps are in `DEPLOYMENT-NEXT-STEPS.md`. |
| Operational stack restart with new image | Not run | The running operational stack was left as it was. |
