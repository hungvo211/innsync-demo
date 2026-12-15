#!/usr/bin/env bash
# Khoi phuc database tu file backup .sql.gz.enc.   bash restore.sh ~/backups/innsync-XXXX.sql.gz.enc
# CANH BAO: xoa database hien tai roi nap lai tu ban backup.
set -euo pipefail
cd "$(dirname "$0")"
FILE="${1:?Thieu duong dan file backup}"
set -a; . ./.env; set +a
[ -f "$FILE" ] || { echo "Khong thay file $FILE"; exit 1; }
echo "Se XOA database hien tai va khoi phuc tu: $FILE"
read -r -p "Go KHOI PHUC de tiep tuc: " A; [ "$A" = "KHOI PHUC" ] || { echo "Huy."; exit 1; }
# Kiem tra giai ma duoc truoc khi xoa gi ca
openssl enc -d -aes-256-cbc -pbkdf2 -iter 200000 -pass env:BACKUP_PASSPHRASE -in "$FILE" | gunzip -t
docker compose stop app
docker compose exec -T db psql -U innsync -d postgres -c "DROP DATABASE IF EXISTS innsync WITH (FORCE)"
docker compose exec -T db psql -U innsync -d postgres -c "CREATE DATABASE innsync OWNER innsync"
openssl enc -d -aes-256-cbc -pbkdf2 -iter 200000 -pass env:BACKUP_PASSPHRASE -in "$FILE" | gunzip | docker compose exec -T db psql -U innsync -d innsync -v ON_ERROR_STOP=1 -q
docker compose start app
echo "Da khoi phuc. Kiem tra: https://$DOMAIN"
