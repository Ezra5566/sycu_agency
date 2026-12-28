# Controlled Stabilization and Final Release

Final audit date: 2026-12-28

Final verdict: **READY WITH EXTERNAL CONFIGURATION PENDING**

The application code, database migrations, clean first-use procedure, tests, worker, 100 MiB video upload, browser checks, backup and restore drill are ready. Production use still needs external values and access that are not in this workspace: real email credentials, the verified payment account, the public domain and TLS reachability from outside mainland China, the server and `agency-lv` storage path, approved official notice templates, an off-host backup destination, and the production administrator credentials.

**Release candidate:** branch `release/production-candidate`. It is not merged into `main`. The GitHub Actions workflow runs automatically for pushes to this branch; check the Actions run for the current commit.

Reports and guide:

- [Deployment next steps](DEPLOYMENT-NEXT-STEPS.md) — step-by-step guide for the university Ubuntu server
- [A. Implementation report](REPORT-A-IMPLEMENTATION.md)
- [B. Test report](REPORT-B-TEST-RESULTS.md)
- [C. Deployment and external accessibility report](REPORT-C-DEPLOYMENT.md)
- [D. Clean first-use report](REPORT-D-FIRST-USE.md)
- [E. Backup and recovery report](REPORT-E-BACKUP-AND-RECOVERY.md)

## Pending external items

1. Real email provider: SMTP URL or webhook URL and sender address. The admin provides the China-based account and password, including reset and deactivation details. Test delivery outside China.
2. Verified institutional payment account in Admissions setup. The system shows no bank details until an administrator enters them.
3. Public DNS name, ports 80/443, TLS certificate, and an external network path that works outside mainland China (or an approved proxy/host arrangement).
4. University server access and the existing `agency-lv` document storage path.
5. Approved original pre-admission and admission notice templates. Automatic generation stays disabled until then. Staff upload the signed official file.
6. Off-host backup destination mounted on the server.
7. Production initial administrator email and strong password.
8. Server deployment and external acceptance checks.

The operational stack was not restarted and its data was not changed during verification. The `.env` value `SYCU_LOGIN_HINTS` was set to `0`; the running API picks it up on the next recreate.
