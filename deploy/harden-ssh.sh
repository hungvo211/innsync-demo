#!/usr/bin/env bash
# CHAY SAU khi da co khoa SSH.  Voi root:  bash harden-ssh.sh "ssh-ed25519 AAAA... innsync"
# Lam: cai khoa cho user innsync, cap sudo cho innsync, roi TAT dang nhap bang mat khau va dang nhap root.
# AN TOAN: sau khi cai khoa, script yeu cau ban mo CUA SO MOI dang nhap thu bang khoa truoc khi khoa cua cu.
set -euo pipefail
[ "$(id -u)" = 0 ] || { echo "Chay bang root."; exit 1; }
KEY="${1:?Thieu khoa cong khai (dong bat dau bang ssh-ed25519 ...)}"
case "$KEY" in ssh-ed25519\ *|ssh-rsa\ *|ecdsa-sha2-*) ;; *) echo "Khong phai khoa cong khai hop le (phai la file .pub)."; exit 1;; esac
id innsync >/dev/null 2>&1 || { echo "Chua co user innsync - chay setup.sh truoc."; exit 1; }
H=/home/innsync/.ssh; install -d -m 700 -o innsync -g innsync "$H"
grep -qxF "$KEY" "$H/authorized_keys" 2>/dev/null || echo "$KEY" >> "$H/authorized_keys"
chown innsync:innsync "$H/authorized_keys"; chmod 600 "$H/authorized_keys"
echo 'innsync ALL=(ALL) NOPASSWD:ALL' > /etc/sudoers.d/innsync; chmod 440 /etc/sudoers.d/innsync
echo
echo "Khoa da duoc cai. BAY GIO mo mot cua so PowerShell MOI va thu:  ssh innsync@<IP>"
echo "Chi khi dang nhap duoc (khong hoi mat khau may chu) moi go tiep."
read -r -p "Da dang nhap duoc bang khoa? Go DA DANG NHAP DUOC: " A; [ "$A" = "DA DANG NHAP DUOC" ] || { echo "Huy - chua khoa gi ca."; exit 1; }
# File 00- de doc truoc 50-cloud-init.conf (OpenSSH lay gia tri dau tien)
cat > /etc/ssh/sshd_config.d/00-innsync-hardening.conf <<'C'
PasswordAuthentication no
KbdInteractiveAuthentication no
PermitRootLogin no
PubkeyAuthentication yes
C
sshd -t
systemctl reload ssh || systemctl reload sshd
echo "Xong. Tu gio chi dang nhap bang: ssh innsync@<IP> (co khoa). Dang nhap root va mat khau da tat."
echo "Giu cua so cu mo den khi da thu lai lan nua trong cua so moi."
