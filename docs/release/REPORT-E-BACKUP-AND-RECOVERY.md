# Report E — Backup and Recovery

Final audit: 2026-12-28.

## Backup contents

`scripts/backup.js` writes one timestamped folder per run:

- `database.dump`: PostgreSQL custom-format dump.
- `documents.tar.gz`: the encrypted documents directory.
- `storage.key`: the encryption key, copied with mode 600.
- `manifest.json`: stack name, database name, table counts, file sizes and SHA-256 checksums, `documentsSource`, retention result, and restore instruction.

When `SYCU_STORAGE_ROOT` is set, the script archives that host directory (the `agency-lv` overlay). Without it, it archives the Docker named volume `${SYCU_STACK_NAME}-documents`. This prevents a backup from silently archiving the unused named volume when documents live on `agency-lv`.

A database dump alone is not a complete backup because documents are encrypted with a separate key.

## Environment values and automation

- `scripts/backup.js` and `scripts/restore-check.js` read values in this order: `SYCU_ENV_FILE`, `.env.backup`, `.env`, `.env.production`. Process environment values take priority.
- `scripts/run-backup.sh` loads `.env.backup` when present and has the executable bit. It writes to `SYCU_BACKUP_ROOT` (default `backups`), calls `backup.js` with `SYCU_BACKUP_KEEP` (default 14), and copies the new folder to `SYCU_BACKUP_OFFSITE` when set.
- Server `.env.backup` values (simple `KEY=VALUE` lines): `SYCU_STACK_NAME`, `POSTGRES_USER`, `POSTGRES_DB`, `POSTGRES_PASSWORD`, `SYCU_STORAGE_ROOT`, `SYCU_STORAGE_KEY_FILE`, `SYCU_BACKUP_ROOT`, `SYCU_BACKUP_KEEP`, `SYCU_BACKUP_OFFSITE`.
- Off-host copy is required. Set `SYCU_BACKUP_OFFSITE` to a mounted remote path (for example an SSHFS/NFS mount or a synced folder). The script copies only; it never deletes files at the off-host destination. If the variable is missing, it prints a warning. Verify the mount with `findmnt` before the run; `mkdir -p` would otherwise write a local copy.
- Retention deletes only older timestamp folders that contain a manifest under the same backup root. It never deletes the newest `keep` folders. It never overwrites an existing backup folder.
- systemd units are in `deploy/systemd/`: `sycu-agency-backup.service` and `sycu-agency-backup.timer` (daily at 02:30, persistent, 10-minute random delay). Install them on the server and keep `WorkingDirectory=/opt/sycu-agency` aligned with the deployment folder. The service uses `EnvironmentFile=-/opt/sycu-agency/.env.backup`.

## Restore check

`scripts/restore-check.js <backup-dir>` never touches the live database. It:

1. Verifies file checksums against the manifest.
2. Creates a temporary scratch database in the same PostgreSQL container.
3. Restores the dump with `pg_restore`.
4. Compares table counts with the manifest.
5. Extracts the document archive and decrypts up to five files with the backed-up key.
6. Fails if fewer files decrypt than `min(manifest.counts.documents, 5)`.
7. Drops the scratch database.

A full emergency restore procedure that preserves the old database and documents is in [DEPLOYMENT-NEXT-STEPS.md](DEPLOYMENT-NEXT-STEPS.md) section 10. It needs approval before pointing live service to restored data.

## Verified results

On the isolated `sycu-agency-audit` stack with the host directory overlay:

- Three backup runs with `SYCU_BACKUP_KEEP=2` and a temp off-site folder:
  - Local folder kept 2 backups; 1 older backup was pruned.
  - Off-site folder received all 3 copies.
  - Manifest showed `documentsSource: host-directory`, users 5, applications 12, documents 75, notices 9.
  - Document archive was 118 MB and contained the 100 MiB video.
- Restore drill: `ok: true`, counts matched, `documentsDecrypted: 5`, `problems: []`.
- Full restore into a scratch database and extracted documents, then API started against the restored data:
  - Test agency signed in.
  - Restored 100 MiB video downloaded with HTTP 200; size 104,857,600 bytes; SHA-256 matched the original.
  - Applications were visible.
- The existing operational backup was not touched.
- Server installation of the timer, real off-host destination, `agency-lv` mount, and backup of the operational stack are pending server access.

## Password and message recovery verified

- Password reset test in production mode (`SYCU_DEMO=0`, no login hints): demo accounts hidden, reset token not returned in the API response, reset email queued with a `${SYCU_PUBLIC_URL}/?resetToken=...` link, token works once, old password fails, token reuse fails.
- Browser checks verified that the login reset screen shows an editable token field and that "Forgot password?" returns to the email request form.
- The `log` email provider only writes to `var/outbox.log`. It does not deliver mail. Configure SMTP (`SYCU_EMAIL_PROVIDER=smtp`, `SMTP_URL`, `SYCU_EMAIL_FROM`) or webhook (`SYCU_EMAIL_PROVIDER=webhook`, `SYCU_EMAIL_WEBHOOK`) before real use.
- The webhook provider was tested against a local HTTP server. Real SMTP delivery, especially from a China-based account to users outside China, is pending credentials and an international delivery test.
- If email fails, an administrator can reset passwords and disable accounts in Accounts (`/users/:id/reset-password` and user status).
- Payment confirmation is always manual by staff. Uploading a proof screenshot never confirms a payment. No bank details are shown until the verified account is configured.
