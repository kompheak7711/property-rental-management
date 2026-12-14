#!/bin/sh
# Double-click in Finder to put the CHETANA Residence website online as a preview behind
# Cloudflare Access, or to update it (scripts/local/website-publish.sh, DL-393).
cd "$(dirname -- "$0")" || exit 1
sh scripts/local/website-publish.sh
status=$?
printf '\nYou can close this window.\n'
exit "$status"
