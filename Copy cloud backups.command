#!/bin/sh
# Double-click in Finder to keep a copy of the cloud server's backups on this Mac, every night
# at 23:00 (scripts/local/cloud-backup-copy.sh, DL-286).
cd "$(dirname -- "$0")" || exit 1
sh scripts/local/cloud-backup-copy.sh setup
status=$?
printf '\nYou can close this window.\n'
exit "$status"
