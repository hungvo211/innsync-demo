#!/usr/bin/env bash
# Cron goi 5 phut mot lan: co ban moi tren main VA bo test tren GitHub da dat thi chay deploy.sh.
# Ban loi bi bo qua cho toi khi co ban moi hon. Nhat ky: ~/auto-update.log
set -euo pipefail
cd "$(dirname "$0")"
REPO="${AUTO_REPO:-hungvo211/innsync-demo}"; API="${AUTO_API:-https://api.github.com}"
BAD="$HOME/.innsync-bad-commit"; LAST="$HOME/.innsync-auto-last"
say() { [ "$(cat "$LAST" 2>/dev/null)" = "$*" ] || echo "$(date '+%F %T') $*"; echo "$*" > "$LAST"; }   # khong lap lai cung mot dong
exec 8>"$HOME/.innsync-auto.lock"; flock -n 8 || exit 0

git fetch -q origin main 2>/dev/null || { say "Khong ket noi duoc GitHub"; exit 0; }
NEW="$(git rev-parse FETCH_HEAD)"; CUR="$(git rev-parse HEAD)"; S="${NEW:0:7}"
[ "$NEW" != "$CUR" ] || exit 0
[ "$NEW" != "$(cat "$BAD" 2>/dev/null)" ] || exit 0
git merge-base --is-ancestor "$CUR" "$NEW" || { say "Ban $S khong noi tiep ban dang chay (lich su main bi sua). Can kiem tra bang tay."; exit 0; }

TEST="$(curl -fsS --max-time 20 "$API/repos/$REPO/actions/runs?head_sha=$NEW&event=push" 2>/dev/null | python3 -c '
import json,sys
r=[x for x in json.load(sys.stdin)["workflow_runs"] if x["path"].split("@")[0]==".github/workflows/server-tests.yml" and x["head_branch"]=="main"]
print((r[0]["conclusion"] or "pending") if r else "none")' 2>/dev/null || echo unknown)"
case "$TEST" in
  success) ;;
  pending|none|unknown) say "Ban $S: cho ket qua test ($TEST)"; exit 0;;
  *) say "Ban $S: test khong dat ($TEST), khong cap nhat"; exit 0;;
esac

say "Ban $S: test dat, bat dau cap nhat"
if bash ./deploy.sh "$NEW" 8>&-; then say "Ban $S: da cap nhat xong"; rm -f "$BAD"
else echo "$NEW" > "$BAD"; say "Ban $S: LOI, dang giu ban cu. Se thu lai khi co ban moi hon"; fi
