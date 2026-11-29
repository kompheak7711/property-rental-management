#!/bin/sh
# /usr/local/sbin/prm-update-gate (DL-287), put there by update-setup.sh. It is the only command
# the update login (prm-update) can run, whatever the SSH client asks for. The "Update cloud"
# job in GitHub asks for "update <commit>"; "status" shows the live version and the last result.
set -eu
request=${SSH_ORIGINAL_COMMAND:-}
case "$request" in
  status) exec sudo -n /usr/local/sbin/prm-cloud-update status ;;
  "update "*) commit=${request#update } ;;
  *) printf 'Only "update <commit>" or "status" is allowed here.\n' >&2; exit 2 ;;
esac
case "$commit" in
  *[!0-9a-f]*|'') printf 'That is not a full commit id.\n' >&2; exit 2 ;;
esac
[ ${#commit} -eq 40 ] || { printf 'That is not a full commit id.\n' >&2; exit 2; }
exec sudo -n /usr/local/sbin/prm-cloud-update update "$commit"
