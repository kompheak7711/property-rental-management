#!/bin/sh
# Closes the cloud server's public SSH door (DL-287), so SSH works only through Cloudflare
# Access. Run it only from a session that came in through Cloudflare, as root:
#
#   ssh chetana-server            (on the Mac mini; docs/CLOUD_SERVER.md)
#   sh /opt/prm/app/deploy/cloud/close-ssh.sh
#
# It refuses in a session that came in by the public door, so it cannot lock you out. If
# Cloudflare is ever down, DigitalOcean's Recovery Console still works: there, run
# "ufw allow OpenSSH" to open the public door again.
set -eu

fail() { printf '\nStopped: %s\n' "$*" >&2; exit 1; }

[ "$(id -u)" = 0 ] || fail "run it as root."
# The address this session came from: SSH_CONNECTION when logged in as root, else who am i.
from=${SSH_CONNECTION:-}
from=${from%% *}
if [ -z "$from" ]; then
  from=$(who am i 2>/dev/null | sed -n 's/.*(\([^)]*\)).*/\1/p')
fi
case "$from" in
  172.31.255.*) ;;
  *) fail "this session did not come through Cloudflare (it came from '${from:-unknown}'). Connect with 'ssh chetana-server' from the Mac mini first." ;;
esac
ufw status | grep -q '172.31.255.0/28' || fail "the firewall has no rule for SSH through Cloudflare; run update-setup.sh first."

ufw delete allow OpenSSH >/dev/null 2>&1 || true
printf 'The public SSH door is closed. SSH now works only through Cloudflare Access.\n'
ufw status verbose | sed -n '1,12p'
