#!/bin/sh
# Runs "docker compose" for the live app on the cloud server with its settings file, from any
# folder: sudo sh deploy/cloud/compose.sh ps   (or logs api, restart web, ...). DL-275.
set -eu
here=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
[ -r /etc/prm/cloud.env ] || { printf 'No /etc/prm/cloud.env: run server-setup.sh first.\n' >&2; exit 1; }
exec docker compose --env-file /etc/prm/cloud.env --project-directory "$here" -f "$here/compose.yaml" "$@"
