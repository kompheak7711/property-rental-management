#!/bin/sh
# /usr/local/sbin/prm-cloud-update (DL-287), put there by update-setup.sh; root only. The update
# login runs it with sudo through prm-update-gate:
#
#   prm-cloud-update update <40-character commit>
#     starts deploy/cloud/update.sh of the live version as the systemd unit "prm-update", so a
#     lost connection cannot stop an update half way, and shows its log until it ends. Exit 0
#     only when the new version is live.
#   prm-cloud-update status
#     shows the live version and the last update's result.
set -eu
UNIT=prm-update
STATE=/var/lib/prm/updates
APP=/opt/prm/app

[ "$(id -u)" = 0 ] || { printf 'Run it as root.\n' >&2; exit 2; }

case "${1:-}" in
  status)
    printf 'live=%s\n' "$(basename "$(readlink -f "$APP")")"
    if systemctl is-active --quiet "$UNIT"; then
      printf 'running=yes\n'
    fi
    cat "$STATE/last-result" 2>/dev/null || printf 'result=none yet\n'
    exit 0
    ;;
  update) commit=${2:-} ;;
  *) printf 'Use: prm-cloud-update update <commit> | status\n' >&2; exit 2 ;;
esac
case "$commit" in
  *[!0-9a-f]*|'') printf 'That is not a full commit id.\n' >&2; exit 2 ;;
esac
[ ${#commit} -eq 40 ] || { printf 'That is not a full commit id.\n' >&2; exit 2; }
if systemctl is-active --quiet "$UNIT"; then
  printf 'An update is already running. Nothing was started.\n' >&2
  exit 3
fi

install -d -m 0700 "$STATE"
log="$STATE/$(date -u +%Y%m%dT%H%M%SZ)-$(printf '%.12s' "$commit").log"
: > "$log"
chmod 0600 "$log"
rm -f "$STATE/last-result"
systemd-run --quiet --unit="$UNIT" --collect --setenv=HOME=/root \
  --property=RuntimeMaxSec=3600 \
  --property=StandardOutput=append:"$log" --property=StandardError=append:"$log" \
  /bin/sh "$APP/deploy/cloud/update.sh" "$commit"

pid=$(systemctl show --property=MainPID --value "$UNIT" 2>/dev/null || printf '0')
if [ "${pid:-0}" -gt 0 ] 2>/dev/null; then
  tail -n +1 --pid="$pid" -f "$log"
else
  cat "$log"
fi
# The unit writes its result as its last act; give it a moment after the log ends.
for _ in 1 2 3 4 5 6 7 8 9 10; do
  [ -s "$STATE/last-result" ] && break
  sleep 1
done
result=$(sed -n 's/^result=//p' "$STATE/last-result" 2>/dev/null || true)
printf 'result=%s\n' "${result:-unknown}"
[ "$result" = ok ]
