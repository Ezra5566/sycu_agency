#!/usr/bin/env bash
# Automated backup entry point for cron or systemd.
# Writes a timestamped backup under SYCU_BACKUP_ROOT, applies retention, and
# copies the new backup to SYCU_BACKUP_OFFSITE when that variable is set.
# Off-host copy is required for a complete backup policy: set the variable to a
# mounted remote path (for example an SSHFS/NFS mount or a synced folder).
set -euo pipefail
cd "$(dirname "$0")/.."

# Optional server backup values: simple KEY=VALUE lines only (no shell syntax).
if [ -f .env.backup ]; then
  set -a
  # shellcheck disable=SC1091
  . ./.env.backup
  set +a
fi

ROOT="${SYCU_BACKUP_ROOT:-backups}"
KEEP="${SYCU_BACKUP_KEEP:-14}"
STAMP="$(node -e "console.log(new Date().toISOString().replace(/[:.]/g, '-'))")"
TARGET="$ROOT/$STAMP"
mkdir -p "$ROOT"

node scripts/backup.js "$TARGET" --keep "$KEEP"

if [ -n "${SYCU_BACKUP_OFFSITE:-}" ]; then
  DEST="${SYCU_BACKUP_OFFSITE%/}/$STAMP"
  mkdir -p "$DEST"
  # Copy only; never delete files at the off-host destination.
  cp -a "$TARGET/." "$DEST/"
  cp -a "$TARGET/manifest.json" "$DEST/manifest.json"
  echo "Off-host copy written to $DEST"
else
  echo "WARNING: SYCU_BACKUP_OFFSITE is not set. Copy $TARGET to another host." >&2
fi
