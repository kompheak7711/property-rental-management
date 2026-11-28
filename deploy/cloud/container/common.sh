#!/bin/sh
# Shared lines of the cloud server's container scripts (deploy/cloud/compose.yaml). Paths only.
PRM_SECRETS=/run/prm-secrets
PRM_KEY_FILE=/run/prm-key/totp_protection_key
PRM_HELPER=/opt/prm/with-protected-key.py
PRM_BLOCKLIST=/opt/prm/password-blocklist.txt

prm_fail() {
  printf '%s\n' "$*" >&2
  exit 1
}

# The one address of the screens, from PRM_DOMAIN (server-setup.sh writes it to
# /etc/prm/cloud.env, for example "app.chetana-residence.com"); refused unless it is a plain
# lower-case host name with at least one dot.
prm_origin() {
  host=${PRM_DOMAIN:-}
  case "$host" in
    ''|-*|*-|.*|*.|*..*|*[!a-z0-9.-]*) prm_fail "PRM_DOMAIN '$host' is not usable; run server-setup.sh again." ;;
    *.*) ;;
    *) prm_fail "PRM_DOMAIN '$host' needs a dot, for example app.chetana-residence.com." ;;
  esac
  printf 'https://%s\n' "$host"
}

# Runs one command as user 10001 with the root-only key on descriptor 4 (the helper checks the
# key file and folder, closes every other descriptor and drops root for good).
prm_with_key() {
  SUDO_UID=10001 SUDO_GID=10001 exec python3 -I "$PRM_HELPER" --key "$PRM_KEY_FILE" --fd 4 -- "$@"
}
