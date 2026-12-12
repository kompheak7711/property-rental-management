#!/bin/sh
# Double-click in Finder to open the test app from anywhere, through a Cloudflare tunnel behind
# Cloudflare Access (scripts/local/outside-access-setup.sh, DL-391).
cd "$(dirname -- "$0")" || exit 1
sh scripts/local/outside-access-setup.sh
status=$?
printf '\nYou can close this window.\n'
exit "$status"
