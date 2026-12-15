#!/usr/bin/env bash
# Backup hang ngay: Postgres (pg_dump) + thu muc du lieu app, nen + ma hoa AES-256 (BACKUP_PASSPHRASE).
# Giu 14 ban moi nhat. Neu dat BACKUP_RSYNC_TARGET trong .env thi dong bo them sang may khac.
set -euo pipefail
cd "$(dirname "$0")"
set -a; . ./.env; set +a
: "${BACKUP_PASSPHRASE:?thieu BACKUP_PASSPHRASE}"
DIR="${BACKUP_DIR:-$HOME/backups}"; mkdir -p "$DIR"; chmod 700 "$DIR"
TS="$(date +%Y%m%d-%H%M%S)"
ENC() { openssl enc -aes-256-cbc -pbkdf2 -iter 200000 -salt -pass env:BACKUP_PASSPHRASE; }
SQL="$DIR/innsync-$TS.sql.gz.enc"; APP="$DIR/innsync-$TS-appdata.tgz.enc"
trap 'rm -f "$SQL.tmp" "$APP.tmp"' EXIT

docker compose exec -T db pg_dump -U innsync -d innsync --no-owner | gzip -9 | ENC > "$SQL.tmp"
[ "$(stat -c %s "$SQL.tmp")" -gt 200 ] || { echo "Backup SQL rong - loi!"; exit 1; }
mv "$SQL.tmp" "$SQL"

docker run --rm -v innsync_appdata:/data:ro alpine tar czf - -C /data . | ENC > "$APP.tmp"
mv "$APP.tmp" "$APP"

ls -1t "$DIR"/innsync-*.sql.gz.enc 2>/dev/null | tail -n +15 | xargs -r rm -f --
ls -1t "$DIR"/innsync-*-appdata.tgz.enc 2>/dev/null | tail -n +15 | xargs -r rm -f --

if [ -n "${BACKUP_RSYNC_TARGET:-}" ]; then rsync -a "$DIR"/ "$BACKUP_RSYNC_TARGET" && echo "Da dong bo ra $BACKUP_RSYNC_TARGET"; fi
echo "Backup xong: $SQL ($(du -h "$SQL" | cut -f1))"
