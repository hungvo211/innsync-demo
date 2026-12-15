#!/usr/bin/env bash
# Dat lich backup 02:30 moi ngay cho user hien tai (innsync).  bash install-cron.sh
set -euo pipefail
cd "$(dirname "$0")"; D="$(pwd)"
LINE="30 2 * * * cd $D && /usr/bin/env bash ./backup.sh >> $HOME/backup.log 2>&1"
( crontab -l 2>/dev/null | grep -v 'backup.sh' ; echo "$LINE" ) | crontab -
echo "Da dat lich: $LINE"; crontab -l
