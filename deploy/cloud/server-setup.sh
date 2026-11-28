#!/bin/sh
# Sets up the live CHETANA app on a new cloud server (DigitalOcean Singapore, Ubuntu 24.04 LTS;
# DL-275). Run once, as root, from the repository copy on the server:
#
#   sudo sh /opt/prm/app/deploy/cloud/server-setup.sh app.chetana-residence.com
#
# It is safe to run again: it keeps every password, key and data folder that is already there.
# What it does:
#  1. installs the security updates, Docker (from Docker's own package source) and the firewall;
#  2. firewall: every incoming connection is refused except SSH (closed later with close-ssh.sh,
#     once SSH through Cloudflare works; DL-287, docs/CLOUD_SERVER.md); outgoing is allowed;
#  3. makes the passwords, the sign-in code key and the backup key in /etc/prm
#     (container/make-secrets.py);
#  4. asks once for the Cloudflare Tunnel token (typed, not shown) and keeps it root-only;
#  5. builds and starts the database, the API, the screens, the tunnel and the timed jobs
#     (backups, health checks, billing; DL-285).
# It prints no password, key or token.
set -eu

fail() { printf '\nStopped: %s\n' "$*" >&2; exit 1; }
step() { printf '\n== %s\n' "$*"; }

here=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
[ "$(id -u)" = 0 ] || fail "run it with sudo."
[ $# -eq 1 ] || fail "give the app address, for example: app.chetana-residence.com"
domain=$1
case "$domain" in
  ''|-*|*-|.*|*.|*..*|*[!a-z0-9.-]*) fail "'$domain' is not a usable address (lower-case letters, digits, dots, hyphens)." ;;
  *.*) ;;
  *) fail "'$domain' needs a dot, for example app.chetana-residence.com." ;;
esac
. /etc/os-release
[ "${ID:-}" = ubuntu ] && [ "${VERSION_ID:-}" = 24.04 ] || fail "this script is for Ubuntu 24.04 LTS."

step "1. Security updates, Docker and the firewall"
export DEBIAN_FRONTEND=noninteractive
apt-get update -q
apt-get upgrade -y -q -o Dpkg::Options::=--force-confold
apt-get install -y -q ca-certificates curl gnupg ufw unattended-upgrades python3
if ! command -v docker >/dev/null 2>&1; then
  install -m 0755 -d /etc/apt/keyrings
  curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
  chmod a+r /etc/apt/keyrings/docker.asc
  printf 'deb [arch=%s signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu %s stable\n' \
    "$(dpkg --print-architecture)" "$VERSION_CODENAME" > /etc/apt/sources.list.d/docker.list
  apt-get update -q
  apt-get install -y -q docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
fi
# Docker's log limits (V1-059), only when no other setting is there.
if [ ! -e /etc/docker/daemon.json ]; then
  install -m 0644 "$here/../../config/deployment/host/docker-daemon.json" /etc/docker/daemon.json
  systemctl restart docker
fi
systemctl enable --now docker unattended-upgrades >/dev/null

step "2. Firewall: nothing comes in except SSH"
ufw default deny incoming >/dev/null
ufw default allow outgoing >/dev/null
ufw allow OpenSSH >/dev/null
ufw --force enable >/dev/null
ufw status verbose | sed -n '1,6p'

step "3. Passwords, keys and data folders"
python3 -I "$here/container/make-secrets.py"
for folder in hr-files inspection-files backups media; do
  install -d -o 10001 -g 10001 -m 0700 "/var/lib/prm/$folder"
done
# The timed jobs write their status files here; the API reads them (both run as user 10001).
install -d -o 10001 -g 10001 -m 2750 /var/lib/prm/status
umask 022
# The live version (DL-287) stays as update.sh left it.
{
  printf 'PRM_DOMAIN=%s\n' "$domain"
  grep -E '^PRM_(IMAGE_TAG|BUILD_VERSION)=' /etc/prm/cloud.env 2>/dev/null || true
} > /etc/prm/cloud.env.new
mv /etc/prm/cloud.env.new /etc/prm/cloud.env
chmod 0644 /etc/prm/cloud.env

step "4. Cloudflare Tunnel token"
if [ -s /etc/prm/cloudflared.env ]; then
  printf 'Kept the token that is already on this server.\n'
else
  [ -t 0 ] || fail "run it in a terminal window: it asks for the tunnel token."
  printf 'Paste the tunnel token from Cloudflare (it is not shown), then press Return: '
  trap 'stty echo 2>/dev/null || true' EXIT INT TERM
  stty -echo
  IFS= read -r token || token=
  stty echo
  printf '\n'
  case "$token" in
    ''|*[!A-Za-z0-9=_.+/-]*) fail "that does not look like a tunnel token; nothing was saved." ;;
  esac
  [ ${#token} -ge 100 ] || fail "that token is too short; copy the whole token. Nothing was saved."
  umask 077
  printf 'TUNNEL_TOKEN=%s\n' "$token" > /etc/prm/cloudflared.env.new
  mv /etc/prm/cloudflared.env.new /etc/prm/cloudflared.env
  chmod 0600 /etc/prm/cloudflared.env
  unset token
  umask 022
fi

step "5. Build and start the app (the first build takes about 10 minutes)"
sh "$here/compose.sh" build --pull
sh "$here/compose.sh" up -d --wait
sh "$here/compose.sh" ps

printf '\nDone. The app runs for https://%s once the tunnel route is set in Cloudflare.\n' "$domain"
printf 'Next: sudo sh %s/jobs-setup.sh (the backup copies to Spaces and your alerts).\n' "$here"
printf 'Then the "Update cloud" button and SSH through Cloudflare: sudo sh %s/update-setup.sh\n' "$here"
printf 'On go-live day only (clean start): sudo sh %s/owner-setup.sh\n' "$here"
