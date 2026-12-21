#!/bin/sh
# Private D1 backup for manafeth-ops. Run on a schedule (e.g. weekly cron)
# from a machine logged in to Wrangler. Never commit the output.
set -eu
OUT_DIR="${1:-$HOME/manafeth-backups}"
mkdir -p "$OUT_DIR"
chmod 700 "$OUT_DIR"
STAMP="$(date +%Y-%m-%d-%H%M)"
FILE="$OUT_DIR/manafeth-ops-db-backup-$STAMP.sql"
wrangler d1 export manafeth-ops-db --remote --output "$FILE"
chmod 600 "$FILE"
# Keep the newest 8 backups.
ls -t "$OUT_DIR"/manafeth-ops-db-backup-*.sql | tail -n +9 | while read -r old; do rm -f "$old"; done
echo "Backup written: $FILE"
