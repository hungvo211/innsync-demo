#!/usr/bin/env bash
# Bat tu dong cap nhat (user innsync):  bash install-auto-update.sh        Tat:  bash install-auto-update.sh off
set -euo pipefail
cd "$(dirname "$0")"; D="$(pwd)"; L="$HOME/auto-update.log"
[ "$(id -un)" != root ] || { echo "Chay bang user innsync, khong phai root."; exit 1; }
rest() { crontab -l 2>/dev/null | grep -v 'auto-update' || true; }
if [ "${1:-}" = off ]; then rest | crontab -; echo "Da tat tu dong cap nhat."; exit 0; fi
for c in python3 curl flock; do command -v $c >/dev/null || { echo "Thieu $c: sudo apt-get install -y python3 curl util-linux"; exit 1; }; done
{ rest
  echo "*/5 * * * * cd $D && /usr/bin/env bash ./auto-update.sh >> $L 2>&1"
  echo "40 3 * * 0 tail -n 2000 $L > $L.auto-update.tmp && cat $L.auto-update.tmp > $L && rm -f $L.auto-update.tmp"
} | crontab -
echo "Da bat: kiem tra ban moi 5 phut mot lan. Nhat ky: tail $L"; crontab -l
