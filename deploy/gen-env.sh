#!/usr/bin/env bash
# Tao file .env voi bi mat ngau nhien. Chay trong thu muc deploy/:  bash gen-env.sh [ten-mien]
# Khong ghi de .env da co. Neu khong co ten mien, dung <ip>.sslip.io (de thu nghiem bang IP, van co HTTPS).
set -euo pipefail
cd "$(dirname "$0")"
[ ! -f .env ] || { echo ".env da ton tai - khong ghi de. Xoa tay neu that su muon tao lai."; exit 1; }
DOMAIN="${1:-}"
if [ -z "$DOMAIN" ]; then
  IP="$(curl -fsS https://ifconfig.me || true)"
  [ -n "$IP" ] || { echo "Khong lay duoc IP. Chay lai kem ten mien: bash gen-env.sh ten-mien.vn"; exit 1; }
  DOMAIN="${IP//./-}.sslip.io"
fi
rnd() { openssl rand -hex "$1"; }
SITEPW="$(openssl rand -base64 24 | tr -dc 'A-Za-z0-9' | head -c 16)"
umask 077
cat > .env <<ENV
DOMAIN=$DOMAIN
POSTGRES_PASSWORD=$(rnd 24)
SITE_PASSWORD=$SITEPW
ADMIN_TOKEN=$(rnd 32)
WEBHOOK_SECRET=$(rnd 24)
DATA_KEY=$(rnd 32)
BACKUP_PASSPHRASE=$(rnd 32)
CHANNEX_API_KEY=
CHANNEX_BASE=https://staging.channex.io/api/v1
BACKUP_RSYNC_TARGET=
ENV
chmod 600 .env
DK="$(grep '^DATA_KEY=' .env | cut -d= -f2)"; BP="$(grep '^BACKUP_PASSPHRASE=' .env | cut -d= -f2)"
echo "Da tao .env (quyen 600). Ten mien: $DOMAIN"
echo
echo "=== LUU 3 GIA TRI SAU VAO TRINH QUAN LY MAT KHAU NGAY (se khong hien lai) ==="
echo "SITE_PASSWORD     = $SITEPW      (mat khau vao trang, cho nguoi test)"
echo "DATA_KEY          = $DK"
echo "BACKUP_PASSPHRASE = $BP"
echo "Mat DATA_KEY: khong doc duoc du lieu khach da ma hoa. Mat BACKUP_PASSPHRASE: khong khoi phuc duoc backup."
echo "KHONG gui cac gia tri nay cho bat ky ai, ke ca trong chat."
