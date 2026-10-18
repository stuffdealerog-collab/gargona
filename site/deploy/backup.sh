#!/usr/bin/env bash
# Daily backup on the VPS host (deploy/systemd/gargona-backup.timer runs it; README, step 9).
#   1. `npm run backup` inside the site container: consistent SQLite copy, integrity check, and —
#      with BACKUP_PUBLIC_KEY in .env — encryption; the plaintext copy is removed. Without the key it
#      fails with exit code 2 in production.
#   2. Copies THIS run's file (the `FILE=` line the backup prints) out of the container into
#      $BACKUP_LOCAL_DIR — never "the newest *.enc in the folder", which could be yesterday's copy.
#   3. Optionally sends it off the server with rclone ($BACKUP_RCLONE_REMOTE, e.g. "b2:gargona-backups").
# Every failure exits non-zero, so `systemctl status gargona-backup` shows it: no silent stale copies.
# It refuses to ship an unencrypted copy: the database carries personal data (24 §4.12).
# Restore test (monthly, on the owner's PC): npm run backup:decrypt -- --key … --in …
set -euo pipefail

SITE_DIR="${SITE_DIR:-/opt/gargona/site}"
BACKUP_LOCAL_DIR="${BACKUP_LOCAL_DIR:-/var/backups/gargona}"
BACKUP_RCLONE_REMOTE="${BACKUP_RCLONE_REMOTE:-}"
KEEP_LOCAL="${KEEP_LOCAL:-30}"

cd "$SITE_DIR"
umask 077
mkdir -p "$BACKUP_LOCAL_DIR"

if ! out="$(docker compose exec -T site npm run --silent backup)"; then
  printf '%s\n' "${out:-}"
  echo "The backup failed inside the container (BACKUP_PUBLIC_KEY missing from .env? see above). Nothing shipped." >&2
  exit 1
fi
printf '%s\n' "$out"

latest="$(printf '%s\n' "$out" | sed -n 's/^FILE=//p' | tr -d '\r' | tail -n 1)"
case "$latest" in
  /*.sqlite.enc) ;;
  *)
    echo "This run made no encrypted copy (FILE='$latest'): set BACKUP_PUBLIC_KEY in .env (npm run backup:keygen on the owner's PC). Nothing shipped." >&2
    exit 1
    ;;
esac

docker compose cp "site:$latest" "$BACKUP_LOCAL_DIR/"
file="$BACKUP_LOCAL_DIR/$(basename "$latest")"
echo "Local copy: $file ($(stat -c %s "$file") bytes)"

if [ -n "$BACKUP_RCLONE_REMOTE" ]; then
  rclone copy "$file" "$BACKUP_RCLONE_REMOTE" --immutable
  echo "Shipped to $BACKUP_RCLONE_REMOTE"
fi

# keep the newest $KEEP_LOCAL local copies
ls -1t "$BACKUP_LOCAL_DIR"/gargona-site-*.sqlite.enc 2>/dev/null | tail -n +"$((KEEP_LOCAL + 1))" | xargs -r rm -f --
