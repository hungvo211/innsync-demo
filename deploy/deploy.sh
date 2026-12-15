#!/usr/bin/env bash
# Cap nhat len ban moi nhat cua nhanh main. Tu backup truoc; neu ban moi loi thi quay ve ban cu.
# Chay trong thu muc deploy/ voi user innsync:  bash deploy.sh
set -euo pipefail
cd "$(dirname "$0")"
[ -f .env ] || { echo "Chua co .env - chay: bash gen-env.sh"; exit 1; }
set -a; . ./.env; set +a

health() { for _ in $(seq 1 30); do docker compose exec -T app wget -qO- http://127.0.0.1:10000/healthz >/dev/null 2>&1 && return 0; sleep 3; done; return 1; }

PREV="$(git rev-parse HEAD)"
if docker compose ps --status running db 2>/dev/null | grep -q db; then
  echo "== Backup truoc khi cap nhat"; bash ./backup.sh
fi
echo "== Lay ma moi"; git pull --ff-only origin main
echo "== Build va chay"; docker compose up -d --build
if health; then
  echo "== OK: app tra loi /healthz"; docker image prune -f >/dev/null
  echo "Thu mo: https://$DOMAIN"
else
  echo "!! App khong len duoc. Quay ve ban truoc ($PREV)"; docker compose logs --tail 50 app || true
  git checkout -q "$PREV"; docker compose up -d --build
  health && echo "Da quay ve ban cu va app chay lai." || echo "App van loi - xem: docker compose logs app"
  exit 1
fi
