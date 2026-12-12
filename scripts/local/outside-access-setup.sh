#!/bin/sh
# DL-391: opens the Mac test app from anywhere, for testing. A Cloudflare tunnel (the program
# cloudflared) calls out from this Mac to Cloudflare, so nothing on the router is opened, and
# Cloudflare Access asks every visitor for a code sent to an allowed email before the app shows.
# Then the app asks for its own password and sign-in code, as on the Wi-Fi.
#
# Double-click "Set up outside access.command" in the repository folder, or:
#
#   sh scripts/local/outside-access-setup.sh        set it up, or check it again
#   sh scripts/local/outside-access-setup.sh off    turn it off (run the set-up to turn it on)
#
# It needs the domain of the address in your Cloudflare account. It keeps the address, the
# tunnel's key file and the tunnel's settings in .local/outside (only your account can open it;
# never committed). The tunnel's key file is written by cloudflared itself and is never shown.
# "Start test app.command" then starts the tunnel, but only while Cloudflare Access guards the
# address.
set -eu
. "$(dirname -- "$0")/common.sh"
cd "$PRM_ROOT"

TUNNEL_NAME=chetana-mac-test
CREDENTIALS="$PRM_OUTSIDE/tunnel.json"
CONFIG="$PRM_OUTSIDE/config.yml"

if [ "${1:-}" = off ]; then
  for file in address config.yml; do
    [ ! -e "$PRM_OUTSIDE/$file" ] || mv -f "$PRM_OUTSIDE/$file" "$PRM_OUTSIDE/$file.off"
  done
  printf 'The outside address is off. Start the test app again to close it now.\n'
  printf 'Run Set up outside access.command to turn it back on.\n'
  exit 0
fi
[ -t 0 ] || prm_fail "Run it in Terminal: double-click Set up outside access.command."

name=$(prm_checked_hostname)
[ -s "$PRM_HTTPS/local-ca.pem" ] ||
  prm_fail "Make the HTTPS certificate first (README, Local run on the Mac mini, step 6)."
case "$PRM_ROOT" in
  *"'"*) prm_fail "The repository folder's path holds a ' sign. Move the folder, then try again." ;;
esac
mkdir -p "$PRM_OUTSIDE"
chmod 700 "$PRM_OUTSIDE"

printf '\n1 of 5: the address\n'
current=$(prm_outside_host)
if [ -n "$current" ]; then
  printf 'Press Return to keep https://%s, or type another address: ' "$current"
else
  printf 'Type the address for the test app, for example test.chetana-residence.com: '
fi
IFS= read -r host || host=
host=$(printf '%s' "$host" | tr '[:upper:]' '[:lower:]' | tr -d ' ')
[ -n "$host" ] || host=$current
case "$host" in
  https://*) host=${host#https://} ;;
esac
host=${host%/}
prm_outside_host_usable "$host" ||
  prm_fail "'$host' is not an address like test.chetana-residence.com. Run this again."

printf '\n2 of 5: the tunnel program cloudflared\n'
if ! command -v cloudflared >/dev/null 2>&1; then
  command -v brew >/dev/null 2>&1 ||
    prm_fail "Homebrew is not installed. Install it from brew.sh, then run this again."
  brew install cloudflared
fi
command -v cloudflared >/dev/null 2>&1 || prm_fail "cloudflared did not install. Run this again."

printf '\n3 of 5: signing in to Cloudflare\n'
if [ ! -s "$HOME/.cloudflared/cert.pem" ]; then
  printf 'A browser page opens. Sign in to Cloudflare, choose the domain of %s,\n' "$host"
  printf 'and press Authorize. Then come back to this window.\n'
  cloudflared tunnel login
fi
printf 'Signed in.\n'

printf '\n4 of 5: the tunnel\n'
if [ ! -s "$CREDENTIALS" ]; then
  # A tunnel of this name made before (for example before the .local folder was cleaned) is
  # reused: cloudflared writes its key file again.
  if ! cloudflared tunnel create --credentials-file "$CREDENTIALS" "$TUNNEL_NAME"; then
    cloudflared tunnel token --cred-file "$CREDENTIALS" "$TUNNEL_NAME" ||
      prm_fail "Cloudflare did not make the tunnel. Run this again in a few minutes."
  fi
fi
tunnel_id=$(sed -n 's/.*"TunnelID":"\([0-9a-f-]*\)".*/\1/p' "$CREDENTIALS")
printf '%s\n' "$tunnel_id" |
  grep -Eq '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' ||
  prm_fail "The tunnel's file in .local/outside is not usable. Delete tunnel.json there, then run this again."
cloudflared tunnel route dns "$tunnel_id" "$host" ||
  prm_fail "Cloudflare did not add $host. Check that its domain is in this Cloudflare account, then run this again."

# The tunnel reaches the screen server on this Mac only, over HTTPS, and checks the screen
# server's certificate against the Mac's own local authority (never "no TLS verify").
umask 077
cat > "$CONFIG.new" <<SETTINGS
# Made by scripts/local/outside-access-setup.sh (DL-391). Never committed.
tunnel: $tunnel_id
credentials-file: '$CREDENTIALS'
ingress:
  - hostname: $host
    service: https://127.0.0.1:5173
    originRequest:
      originServerName: $name.local
      caPool: '$PRM_HTTPS/local-ca.pem'
  - service: http_status:404
SETTINGS
cloudflared tunnel --config "$CONFIG.new" ingress validate >/dev/null ||
  prm_fail "cloudflared refused the tunnel settings. Run this again."
printf '%s\n' "$host" > "$PRM_OUTSIDE/address"
mv -f "$CONFIG.new" "$CONFIG"
printf 'The tunnel is ready for https://%s.\n' "$host"

printf '\n5 of 5: Cloudflare Access\n'
if prm_outside_guarded "$host"; then
  printf 'Cloudflare Access guards https://%s.\n\n' "$host"
  printf 'Done. Start the test app again (Start test app.command), then open\n'
  printf 'https://%s on any phone, iPad or computer.\n' "$host"
  printf 'Keep this Mac awake: System Settings, Energy, turn on "Prevent automatic sleeping\n'
  printf 'when the display is off".\n'
  exit 0
fi
printf 'Cloudflare Access does not guard https://%s yet, so the tunnel stays off.\n' "$host"
printf 'In the Cloudflare dashboard, once:\n'
printf '  1. Zero Trust, Access, Applications, Add an application, Self-hosted.\n'
printf '  2. Name: CHETANA test app. Add the public hostname %s.\n' "$host"
printf '  3. Add a policy: name "Testers", action Allow, Include, Emails: your email and the\n'
printf '     email of each person who may test. Save.\n'
printf '  4. Login methods: keep "One-time PIN" (a code is sent to that email).\n'
printf 'Then run Set up outside access.command again to check it.\n'
exit 1
