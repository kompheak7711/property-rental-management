#!/bin/sh
# Sets up the "Update cloud" button in GitHub and SSH through Cloudflare on the cloud server
# (DL-287). Run it after server-setup.sh and jobs-setup.sh, in your own terminal window:
#
#   sudo sh /opt/prm/app/deploy/cloud/update-setup.sh
#
# First, in Cloudflare (docs/CLOUD_SERVER.md, "The Update cloud button"): the service token
# "github-update", the Access application for the SSH address, and the tunnel's SSH address.
# What it does:
#  1. installs git, keeps a 2 GB swap file so the builds fit next to the running app, and lets
#     SSH accept keys only (when your own login already uses a key);
#  2. lets only the tunnel's small Docker network reach SSH through the firewall (the public SSH
#     door stays open until you run close-ssh.sh from a session through Cloudflare);
#  3. keeps a copy of the code from GitHub and puts the app folder in the versions layout
#     (/opt/prm/releases, with /opt/prm/app pointing at the live version);
#  4. makes the update login "prm-update": its new key can only start an update of a merged
#     version (prm-update-gate), with no terminal and no forwarding, nothing else;
#  5. asks for the service token's Client ID and Client Secret (the secret is not shown; neither
#     is saved on the server);
#  6. shows one line to paste into GitHub as the secret CLOUD_UPDATE_ACCESS, then clears the
#     screen. Each run makes a new key, so paste the new line again after each run.
set -eu

fail() { printf '\nStopped: %s\n' "$*" >&2; exit 1; }
step() { printf '\n== %s\n' "$*"; }

REPOSITORY_URL=https://github.com/kompheak7711/property-rental-management.git
BRANCH=implementation/foundation
TUNNEL_NETWORK=172.31.255.0/28

here=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
[ "$(id -u)" = 0 ] || fail "run it with sudo."
[ -t 0 ] && [ -t 1 ] || fail "run it in a terminal window."
[ -r /etc/prm/cloud.env ] || fail "run server-setup.sh first."
command -v docker >/dev/null 2>&1 || fail "Docker is missing; run server-setup.sh first."
grep -q 'sshhost' "$here/compose.yaml" || fail "this copy of the app is too old for the update button."
domain=$(sed -n 's/^PRM_DOMAIN=//p' /etc/prm/cloud.env | tail -n 1)
[ -n "$domain" ] || fail "no app address in /etc/prm/cloud.env; run server-setup.sh first."

work=$(mktemp -d)
# Typing shows again and the new private key is removed even if the window is closed.
trap 'stty echo 2>/dev/null || true; rm -rf "$work"' EXIT INT TERM HUP
chmod 0700 "$work"

step "1. git, a swap file for the builds, and SSH by key only"
export DEBIAN_FRONTEND=noninteractive
apt-get update -q >/dev/null
apt-get install -y -q git openssh-client >/dev/null
if [ -z "$(swapon --show --noheadings 2>/dev/null)" ]; then
  if [ ! -e /swapfile ]; then
    fallocate -l 2G /swapfile
    chmod 0600 /swapfile
    mkswap /swapfile >/dev/null
  fi
  swapon /swapfile
  grep -q '^/swapfile ' /etc/fstab || printf '/swapfile none swap sw 0 0\n' >> /etc/fstab
fi
printf 'vm.swappiness=10\n' > /etc/sysctl.d/90-prm-swap.conf
sysctl -q -p /etc/sysctl.d/90-prm-swap.conf || true
swapon --show

# Password logins are turned off only when the person running this already signs in with a key,
# so nobody is locked out.
login_user=${SUDO_USER:-root}
login_home=$(getent passwd "$login_user" | cut -d: -f6)
key_only=no
if [ -n "$login_home" ] && [ -s "$login_home/.ssh/authorized_keys" ]; then
  key_only=yes
fi
{
  printf '# CHETANA cloud server (DL-287), written by deploy/cloud/update-setup.sh.\n'
  if [ "$key_only" = yes ]; then
    printf 'PasswordAuthentication no\nKbdInteractiveAuthentication no\n'
    printf 'PermitRootLogin prohibit-password\n'
  fi
  # No Match block here: in a file included at the top of sshd_config it would also cover the
  # lines after the include. The update key's own line (step 4, "restrict,command=") ties it to
  # the gate with no terminal and no forwarding.
} > /etc/ssh/sshd_config.d/10-prm.conf.new
chmod 0644 /etc/ssh/sshd_config.d/10-prm.conf.new
mv -f /etc/ssh/sshd_config.d/10-prm.conf.new /etc/ssh/sshd_config.d/10-prm.conf
if ! sshd -t; then
  rm -f /etc/ssh/sshd_config.d/10-prm.conf
  fail "the SSH settings were refused; nothing was changed in SSH."
fi
# Ubuntu 24.04 may start SSH only when someone connects; then the next connection reads it.
systemctl try-reload-or-restart ssh.service 2>/dev/null || true
if [ "$key_only" = yes ]; then
  printf 'SSH now takes keys only.\n'
else
  printf 'Your login %s has no SSH key, so SSH passwords stay on. Add a key and run this again.\n' "$login_user"
fi

step "2. Firewall: the tunnel may reach SSH"
ufw allow from "$TUNNEL_NETWORK" to any port 22 proto tcp comment 'SSH through Cloudflare (DL-287)' >/dev/null
ufw status | sed -n '1,12p'
# cloudflared joins its SSH network (compose.yaml, "sshhost").
sh "$here/compose.sh" up -d --no-build --no-deps cloudflared

step "3. The code from GitHub and the versions layout"
if [ ! -d /opt/prm/repo.git ]; then
  git init --quiet --bare /opt/prm/repo.git
  git -C /opt/prm/repo.git remote add origin "$REPOSITORY_URL"
fi
git -C /opt/prm/repo.git fetch --quiet origin "+refs/heads/$BRANCH:refs/remotes/origin/$BRANCH" \
  || fail "the server could not get the code from GitHub. If the repository is private now, tell Claude: the update then needs a deploy key and GitHub Pro."
install -d -m 0755 /opt/prm/releases
if [ ! -L /opt/prm/app ]; then
  [ -d /opt/prm/app ] || fail "/opt/prm/app is missing."
  [ ! -e /opt/prm/releases/first ] || fail "/opt/prm/releases/first is in the way."
  # The running app keeps working: the containers do not use this folder after the build.
  mv /opt/prm/app /opt/prm/releases/first
  ln -s releases/first /opt/prm/app
fi
printf 'Live version folder: %s\n' "$(readlink -f /opt/prm/app)"

step "4. The update login (it can only start an update)"
if ! id prm-update >/dev/null 2>&1; then
  useradd --system --create-home --home-dir /var/lib/prm-update --shell /bin/sh prm-update
fi
# No password at all (a key only); a "locked" account would be refused by SSH.
usermod -p '*' prm-update
install -o root -g root -m 0755 "$here/host/update-gate.sh" /usr/local/sbin/prm-update-gate
install -o root -g root -m 0700 "$here/host/cloud-update.sh" /usr/local/sbin/prm-cloud-update
printf 'prm-update ALL=(root) NOPASSWD: /usr/local/sbin/prm-cloud-update\n' > /etc/sudoers.d/.prm-update.new
chmod 0440 /etc/sudoers.d/.prm-update.new
visudo -cqf /etc/sudoers.d/.prm-update.new || fail "the sudo rule was refused."
mv -f /etc/sudoers.d/.prm-update.new /etc/sudoers.d/prm-update
install -d -m 0700 /var/lib/prm/updates
ssh-keygen -q -t ed25519 -N '' -C prm-update-github -f "$work/key"
install -d -o prm-update -g prm-update -m 0700 /var/lib/prm-update/.ssh
{
  printf 'restrict,command="/usr/local/sbin/prm-update-gate" '
  cat "$work/key.pub"
} > /var/lib/prm-update/.ssh/authorized_keys.new
chown prm-update:prm-update /var/lib/prm-update/.ssh/authorized_keys.new
chmod 0600 /var/lib/prm-update/.ssh/authorized_keys.new
mv -f /var/lib/prm-update/.ssh/authorized_keys.new /var/lib/prm-update/.ssh/authorized_keys
printf 'A new update key is made; an older key no longer works.\n'

step "5. The Cloudflare service token"
default_host="ssh.${domain#*.}"
printf 'The SSH address in Cloudflare. Press Return for %s: ' "$default_host"
IFS= read -r ssh_host || ssh_host=
ssh_host=${ssh_host:-$default_host}
case "$ssh_host" in
  ''|-*|*-|.*|*.|*..*|*[!a-z0-9.-]*) fail "'$ssh_host' is not a usable address." ;;
  *.*) ;;
  *) fail "'$ssh_host' needs a dot." ;;
esac
printf 'Paste the Client ID of the service token github-update, then press Return: '
IFS= read -r client_id || client_id=
case "$client_id" in
  *.access) ;;
  *) fail "a Client ID ends in .access; nothing was saved in GitHub yet." ;;
esac
case "$client_id" in
  *[!a-z0-9.]*) fail "that Client ID has letters it should not have." ;;
esac
printf 'Paste its Client Secret (it is not shown), then press Return: '
stty -echo
IFS= read -r client_secret || client_secret=
stty echo
printf '\n'
case "$client_secret" in
  ''|*[!A-Za-z0-9]*) fail "that does not look like a Client Secret." ;;
esac
[ ${#client_secret} -ge 32 ] || fail "that Client Secret is too short; copy the whole secret."
host_key=$(cut -d' ' -f1,2 /etc/ssh/ssh_host_ed25519_key.pub)

step "6. The line for GitHub"
# The values reach Python on standard input only; the line is shown once and never saved.
bundle=$(
  {
    printf '%s\n' "$ssh_host" "$domain" "$client_id" "$client_secret" "$host_key"
    cat "$work/key"
  } | python3 -I -c '
import base64, json, sys
lines = sys.stdin.read().split("\n")
ssh_host, app_host, access_id, access_secret, host_key = lines[:5]
value = {
    "ssh_host": ssh_host,
    "app_host": app_host,
    "user": "prm-update",
    "known_host": ssh_host + " " + host_key,
    "key": "\n".join(lines[5:]).strip() + "\n",
    "access_id": access_id,
    "access_secret": access_secret,
}
print(base64.b64encode(json.dumps(value, separators=(",", ":")).encode()).decode())
'
)
client_secret=
rm -f "$work/key"
printf 'In GitHub: the repository, Settings, Environments, "cloud", Environment secrets,\n'
printf 'Add secret. Name: CLOUD_UPDATE_ACCESS. Value: the whole line below (it is one line).\n'
printf 'It opens the server for updates: paste it only there, never in a chat or a file.\n\n'
printf '%s\n' "$bundle"
bundle=
printf '\nPress Return when it is saved in GitHub; the screen is then cleared: '
IFS= read -r _ || true
printf '\033[3J\033[2J\033[H'
printf 'Done. Claude can now run "Update cloud" in GitHub; you approve it there.\n'
printf 'Once "ssh chetana-server" works from the Mac mini, close the public SSH door from that\n'
printf 'session: sh %s/close-ssh.sh\n' "$here"
