#!/bin/sh
# Shared settings of the local run on the Mac mini (login sub-slice L7c, owner answers (a) to
# Q-2026-10-21-155 and Q-2026-10-21-159; technical points Q-2026-10-24-189). Sourced by the
# other scripts in this folder. It holds paths and names only, never a password or a key.

# The repository root, from this file's place.
PRM_ROOT=$(CDPATH= cd -- "$(dirname -- "$0")/../.." && pwd)
PRM_LOCAL="$PRM_ROOT/.local"
PRM_SECRETS="$PRM_LOCAL/secrets"
PRM_HTTPS="$PRM_LOCAL/https"
# Fixed places (README step 2), so a changed environment cannot make sudo run another file.
PRM_KEY_FILE=/usr/local/etc/prm/totp_protection_key
PRM_HELPER=/usr/local/libexec/prm/with-protected-key.py
PRM_BLOCKLIST="$PRM_ROOT/config/password-blocklist.txt"
PRM_POSTGRES_PORT="${POSTGRES_PORT:-5432}"
# uv waits only 30 seconds for a download by default; on the office Wi-Fi a large package
# (fonttools for the Invoice PDF, DL-180) took longer and stopped the test app (13/11/2026).
UV_HTTP_TIMEOUT="${UV_HTTP_TIMEOUT:-600}"
export UV_HTTP_TIMEOUT
# The Invoice PDF (DL-180) uses WeasyPrint, which loads Pango from Homebrew. Python made by uv
# does not look in Homebrew's folder on an Apple-chip Mac, so the PDF could not be made
# (13/11/2026, "invoice_pdf_failed"). WeasyPrint's own advice: name the folder here. macOS
# keeps its usual folders after it.
if [ "$(uname -s)" = Darwin ] && [ -d /opt/homebrew/lib ]; then
  DYLD_FALLBACK_LIBRARY_PATH="/opt/homebrew/lib:${DYLD_FALLBACK_LIBRARY_PATH:-/usr/local/lib:/usr/lib}"
  export DYLD_FALLBACK_LIBRARY_PATH
fi

# The Mac mini's local network name (for example "office-mac"), so the iPad on the same Wi-Fi
# can open https://office-mac.local:5173. PRM_LOCAL_HOSTNAME may name it instead. It is made
# lower case, because browsers send the address (the Origin) in lower case and the API compares
# it exactly; a Mac's name is often mixed case, such as "Soks-Mac-mini".
prm_local_hostname() {
  if [ -n "${PRM_LOCAL_HOSTNAME:-}" ]; then
    printf '%s\n' "$PRM_LOCAL_HOSTNAME"
  elif command -v scutil >/dev/null 2>&1; then
    scutil --get LocalHostName
  else
    hostname -s
  fi | tr '[:upper:]' '[:lower:]'
}

# The name, refused when it is empty or holds anything but letters, digits and hyphens.
prm_checked_hostname() {
  name=$(prm_local_hostname) || name=
  case "$name" in
    ''|-*|*-|*[!a-z0-9-]*) prm_fail "The local network name '$name' is not usable; set PRM_LOCAL_HOSTNAME." ;;
  esac
  printf '%s\n' "$name"
}

prm_origin() {
  name=$(prm_checked_hostname) || exit 1
  printf 'https://%s.local:5173\n' "$name"
}

prm_fail() {
  printf '%s\n' "$*" >&2
  exit 1
}

# DL-391: the Mac test app opened from anywhere through a Cloudflare tunnel, behind Cloudflare
# Access. "Set up outside access.command" keeps its files in .local/outside (never committed):
# the address, the tunnel's own key file and the tunnel's settings.
PRM_OUTSIDE="$PRM_LOCAL/outside"
PRM_OUTSIDE_HOST_SHAPE='^[a-z0-9]([a-z0-9-]*[a-z0-9])?([.][a-z0-9]([a-z0-9-]*[a-z0-9])?)+$'

# Whether $1 is a usable outside address: lower-case letters, digits and hyphens, in two or more
# parts joined by dots (for example test.chetana-residence.com).
prm_outside_host_usable() {
  printf '%s\n' "$1" | grep -Eq "$PRM_OUTSIDE_HOST_SHAPE"
}

# The outside address, or nothing when it is not set up (or the file holds anything else).
prm_outside_host() {
  [ -s "$PRM_OUTSIDE/address" ] || return 0
  host=$(sed -n 1p "$PRM_OUTSIDE/address")
  if prm_outside_host_usable "$host"; then
    printf '%s\n' "$host"
  fi
}

# Whether Cloudflare Access guards https://$1: a visitor without an Access sign-in must be sent
# to the Cloudflare Access sign-in page (TEAM.cloudflareaccess.com). Anything else, no answer
# (no internet) included, counts as not guarded, so the tunnel stays off.
prm_outside_guarded() {
  where=$(curl --silent --output /dev/null --max-time 20 --header 'Accept: text/html' \
    --write-out '%{redirect_url}' "https://$1/" 2>/dev/null) || where=
  rest=${where#https://}
  [ "$rest" != "$where" ] || return 1
  site=${rest%%/*}
  case "$site" in
    *[!a-z0-9.-]*) return 1 ;;
    *.cloudflareaccess.com) return 0 ;;
  esac
  return 1
}

# The eight database password files the compose service reads (README, PostgreSQL and
# migrations).
PRM_PASSWORD_NAMES="admin migration runtime financial backup restore human_admin bootstrap"

prm_export_password_files() {
  for name in $PRM_PASSWORD_NAMES; do
    file="$PRM_SECRETS/postgres_${name}_password"
    [ -s "$file" ] || prm_fail "Missing $file. Run: sh scripts/local/make-secrets.sh"
    variable=$(printf 'POSTGRES_%s_PASSWORD_FILE' "$name" | tr '[:lower:]' '[:upper:]')
    export "$variable=$file"
  done
}
