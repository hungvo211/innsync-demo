#!/usr/bin/env bash
# Thu deploy.sh va auto-update.sh voi docker, GitHub va crontab gia. Khong dung toi may that.
set -euo pipefail
SRC="$(cd "$(dirname "$0")" && pwd)"; W="$(mktemp -d)"; trap 'rm -rf "$W"' EXIT
export HOME="$W/home" HEALTH_WAIT=0 AUTO_REPO=a/b AUTO_API="file://$W/api" PATH="$W/bin:$PATH" GIT_CONFIG_GLOBAL=/dev/null
export GIT_AUTHOR_NAME=t GIT_AUTHOR_EMAIL=t@t GIT_COMMITTER_NAME=t GIT_COMMITTER_EMAIL=t@t
mkdir -p "$HOME" "$W/bin"
cat > "$W/bin/docker" <<'D'
#!/bin/bash
R="$(git rev-parse --show-toplevel)"; V="$(cat "$R/version")"; echo "$*" >> "$HOME/docker.log"
case "$*" in
  *"up -d --build"*) [ "$V" != nobuild ] || exit 1; echo "$V" > "$HOME/running";;
  *wget*) [ "$(cat "$HOME/running")" != sick ];;
  *"ps --status running"*) [ "$(cat "$HOME/running")" = badweb ] && echo db || echo "db caddy";;
esac
D
cat > "$W/bin/curl" <<'D'
#!/bin/bash
cat "$HOME/api.json"
D
cat > "$W/bin/crontab" <<'D'
#!/bin/bash
if [ "$1" = -l ]; then [ -s "$HOME/cron" ] && cat "$HOME/cron"; else cat > "$HOME/cron.n"; mv "$HOME/cron.n" "$HOME/cron"; fi
D
chmod +x "$W/bin/"*
git init -q -b main "$W/up"; cd "$W/up"; mkdir deploy; cp "$SRC"/{deploy,auto-update,install-auto-update}.sh deploy/
echo 'echo "backup $BACKUP_DIR" >> "$HOME/backup.log"' > deploy/backup.sh; echo .env > .gitignore; echo v1 > version; git add -A; git commit -qm v1
git clone -q "$W/up" "$W/srv"; echo DOMAIN=x > "$W/srv/deploy/.env"; echo v1 > "$HOME/running"
push() { cd "$W/up"; echo "$1" > version; git commit -qam "$1"; SHA="$(git rev-parse HEAD)"; }
tests() { printf '{"workflow_runs":[{"path":".github/workflows/server-tests.yml","head_branch":"main","conclusion":%s}]}' "$1" > "$HOME/api.json"; }
auto() { (cd "$W/srv/deploy" && bash ./auto-update.sh >> "$HOME/log" 2>&1); }
is() { [ "$2" = "$3" ] && echo "ok - $1" || { echo "not ok - $1: '$2' != '$3'"; cat "$HOME/log"; exit 1; }; }
run() { cat "$HOME/running"; }

tests null; auto; is "khong co ban moi: khong lam gi" "$(cat "$HOME/log")" ""
push v2; auto; auto; is "test dang chay: cho" "$(run) $(grep -c 'cho ket qua' "$HOME/log")" "v1 1"
tests '"failure"'; auto; is "test hong: khong cap nhat" "$(run)" v1
echo broken > "$HOME/api.json"; auto; is "GitHub tra loi la: khong cap nhat" "$(run)" v1
tests '"success"'; auto; is "test dat: cap nhat" "$(run) $(git -C "$W/srv" rev-parse HEAD)" "v2 $SHA"
is "co backup rieng truoc khi cap nhat" "$(cat "$HOME/backup.log")" "backup $HOME/backups-deploy"
push sick; auto; is "ban loi: quay ve ban cu" "$(run) $(cat "$W/srv/version")" "v2 v2"
n=$(wc -l < "$HOME/docker.log"); auto; is "khong thu lai ban loi" "$(wc -l < "$HOME/docker.log")" "$n"
push nobuild; auto; is "build hong: quay ve ban cu" "$(run) $(cat "$W/srv/version")" "v2 v2"
push badweb; auto; is "web (Caddy) khong len: quay ve ban cu" "$(run) $(cat "$W/srv/version")" "v2 v2"
push v3; auto; is "ban sua loi: cap nhat tiep duoc" "$(run) $(cat "$W/srv/version")" "v3 v3"
push v4; (cd "$W/srv/deploy" && bash ./deploy.sh > /dev/null); is "chay tay van duoc" "$(run)" v4
cd "$W/up"; git reset -q --hard HEAD~2; push evil; auto; is "lich su main bi sua: khong cap nhat" "$(run)" v4
if [ "$(id -u)" != 0 ]; then cd "$W/srv/deploy"; echo '30 2 * * * x backup.sh' > "$HOME/cron"; bash install-auto-update.sh >/dev/null; bash install-auto-update.sh >/dev/null
  is "cron: giu backup, khong trung dong" "$(wc -l < "$HOME/cron") $(grep -c backup.sh "$HOME/cron")" "3 1"; bash install-auto-update.sh off >/dev/null; is "cron: tat" "$(cat "$HOME/cron")" '30 2 * * * x backup.sh'; fi
echo "Tat ca dat."
