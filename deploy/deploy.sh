#!/usr/bin/env bash
# Cap nhat len ban moi nhat cua nhanh main. Tu backup truoc; neu ban moi loi thi quay ve ban cu.
# Chay trong thu muc deploy/ voi user innsync:  bash deploy.sh [ma-commit]
set -euo pipefail
cd "$(dirname "$0")"
[ -f .env ] || { echo "Chua co .env - chay: bash gen-env.sh"; exit 1; }
# Chi mot lan cap nhat tai mot thoi diem (chay tay va tu dong khong giam chan nhau)
exec 9>"$HOME/.innsync-deploy.lock"; flock -w 600 9 || { echo "Dang co lan cap nhat khac chay."; exit 1; }
set -a; . ./.env; set +a

health() { for _ in $(seq 1 30); do docker compose exec -T app wget -qO- http://127.0.0.1:10000/healthz >/dev/null 2>&1 && return 0; sleep "${HEALTH_WAIT:-3}"; done; return 1; }
up() {
  APP_VERSION="$(git rev-parse --short HEAD)"; export APP_VERSION; docker compose up -d --build 9>&- || return 1
  # Caddyfile la mot tep don: container chi thay ban moi khi duoc tao lai
  git diff --quiet "$PREV" "$TOP" -- Caddyfile || docker compose up -d --no-deps --force-recreate caddy 9>&-
}
web() { sleep "${HEALTH_WAIT:-3}"; docker compose ps --status running caddy 2>/dev/null | grep -q caddy; }

PREV="$(git rev-parse HEAD)"
if docker compose ps --status running db 2>/dev/null | grep -q db; then
  # De rieng, khong day cac ban backup hang ngay ra khoi danh sach 14 ban
  echo "== Backup truoc khi cap nhat"; BACKUP_DIR="$HOME/backups-deploy" bash ./backup.sh
fi
echo "== Lay ma moi"; git fetch -q origin main; git merge --ff-only "${1:-FETCH_HEAD}"; TOP="$(git rev-parse HEAD)"
echo "== Build va chay"
if up && health && web; then
  echo "== OK: app tra loi /healthz (ban $(git rev-parse --short HEAD))"; docker image prune -f >/dev/null
  echo "Thu mo: https://$DOMAIN"
else
  echo "!! Ban moi khong chay duoc. Quay ve ban truoc ($PREV)"; docker compose logs --tail 50 app || true
  git checkout -q "$PREV"; up || true
  health && echo "Da quay ve ban cu va app chay lai." || echo "App van loi - xem: docker compose logs app"
  exit 1
fi
