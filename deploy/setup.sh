#!/usr/bin/env bash
# Thiet lap may chu Ubuntu moi tinh. Chay voi quyen root:  bash setup.sh
# Lam: cap nhat he thong, tuong lua (22/80/443), fail2ban, tu cap nhat ban va, Docker, user 'innsync', swap, mui gio VN.
# KHONG doi cach dang nhap SSH (viec do nam o harden-ssh.sh, chay SAU khi da co khoa SSH).
set -euo pipefail
[ "$(id -u)" = 0 ] || { echo "Chay bang root (hoac sudo)."; exit 1; }
export DEBIAN_FRONTEND=noninteractive

echo "== 1/7 Cap nhat he thong"
apt-get update -y
apt-get upgrade -y
apt-get install -y ca-certificates curl git ufw fail2ban unattended-upgrades openssl rsync cron

echo "== 2/7 Mui gio"
timedatectl set-timezone Asia/Ho_Chi_Minh || true

echo "== 3/7 Tuong lua: chi mo 22 (SSH), 80, 443"
ufw default deny incoming
ufw default allow outgoing
ufw allow 22/tcp
ufw allow 80/tcp
ufw allow 443/tcp
ufw --force enable

echo "== 4/7 fail2ban (chan do mat khau SSH)"
cat > /etc/fail2ban/jail.d/innsync.local <<'J'
[sshd]
enabled = true
maxretry = 5
findtime = 10m
bantime = 1h
J
systemctl enable --now fail2ban
systemctl restart fail2ban

echo "== 5/7 Tu dong cai ban va bao mat"
cat > /etc/apt/apt.conf.d/20auto-upgrades <<'J'
APT::Periodic::Update-Package-Lists "1";
APT::Periodic::Unattended-Upgrade "1";
J
systemctl enable --now unattended-upgrades || true

echo "== 6/7 Docker"
if ! command -v docker >/dev/null 2>&1; then
  curl -fsSL https://get.docker.com | sh
fi
systemctl enable --now docker

echo "== 7/7 User 'innsync' va swap"
if ! id innsync >/dev/null 2>&1; then
  adduser --disabled-password --gecos "" innsync
fi
usermod -aG docker innsync
[ -d /opt/innsync ] && chown -R innsync:innsync /opt/innsync || true
if ! swapon --show | grep -q .; then
  fallocate -l 2G /swapfile && chmod 600 /swapfile && mkswap /swapfile && swapon /swapfile
  grep -q '/swapfile' /etc/fstab || echo '/swapfile none swap sw 0 0' >> /etc/fstab
fi

echo
echo "XONG. Buoc tiep theo: su - innsync   (xem RUNBOOK-VPS.md muc 3)"
