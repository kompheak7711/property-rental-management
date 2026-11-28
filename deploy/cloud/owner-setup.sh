#!/bin/sh
# Makes the first Owner account on the cloud server, once (Flow 4, go-live with a clean start),
# then the one Property and its billing helper (DL-285), so the screens and the timed jobs find
# them. Run it in your own terminal window on the server: sudo sh deploy/cloud/owner-setup.sh
# It shows the sign-in key and the recovery codes only in that window. DL-275.
set -eu
here=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
[ "$(id -u)" = 0 ] || { printf 'Run it with sudo.\n' >&2; exit 1; }
[ -t 0 ] && [ -t 1 ] || { printf 'Run it in a terminal window.\n' >&2; exit 1; }
sh "$here/compose.sh" run --rm owner-setup "$@"
printf '\nSetting up the Property and its billing helper...\n'
sh "$here/compose.sh" run --rm property-setup
printf 'Done. Sign in at the app address with the Owner account.\n'
