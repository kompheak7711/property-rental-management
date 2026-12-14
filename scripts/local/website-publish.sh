#!/bin/sh
# DL-393: puts the CHETANA Residence website (website/site/index.html) online at
# https://chetana-residence.com and https://www.chetana-residence.com, as a PREVIEW: Cloudflare
# Access must ask every visitor for a code sent to an allowed email. After it puts the site
# online, it checks both addresses from the outside. If either one shows the site without the
# Access sign-in, it takes the site down again at once and says what to set up.
#
# Double-click "Put website online.command" in the repository folder, or:
#
#   sh scripts/local/website-publish.sh        put the website online, or update it
#   sh scripts/local/website-publish.sh off    take the website offline
#
# It needs the domain in your Cloudflare account, Node.js 22 or newer, and the Access
# application for both addresses (README, "The website"). Cloudflare is used through
# `npx wrangler` (Cloudflare's own command line), signed in once in the browser.
set -eu
. "$(dirname -- "$0")/common.sh"
cd "$PRM_ROOT"

WRANGLER_VERSION=4.151.3
CONFIG="$PRM_ROOT/website/wrangler.toml"
HOSTS="chetana-residence.com www.chetana-residence.com"
# Seconds between checks, and how many checks before it gives up (about 3 minutes).
WAIT=${PRM_WEBSITE_CHECK_WAIT:-10}
TRIES=${PRM_WEBSITE_CHECK_TRIES:-18}

wrangler() {
  WRANGLER_SEND_METRICS=false npx --yes "wrangler@$WRANGLER_VERSION" "$@"
}

take_down() {
  if wrangler delete --config "$CONFIG" --force; then
    printf '   The website is offline.\n'
  else
    printf '   Could not take the website down. In the Cloudflare dashboard, delete the Worker\n' >&2
    printf '   chetana-website (Compute, Workers & Pages), then tell Claude.\n' >&2
  fi
}

# The answer to a visitor without an Access sign-in at https://$1/: "CODE REDIRECT".
# With "direct", it asks Cloudflare's DNS itself, so an old "no such address" kept by this Mac
# does not hide the new site.
ask() {
  if [ "${2:-}" = direct ]; then
    curl --silent --output /dev/null --max-time 20 --header 'Accept: text/html' \
      --doh-url https://cloudflare-dns.com/dns-query \
      --write-out '%{http_code} %{redirect_url}' "https://$1/" 2>/dev/null || true
  else
    curl --silent --output /dev/null --max-time 20 --header 'Accept: text/html' \
      --write-out '%{http_code} %{redirect_url}' "https://$1/" 2>/dev/null || true
  fi
}

# guarded, open or none. "guarded" is a redirect to the Cloudflare Access sign-in page
# (TEAM.cloudflareaccess.com); any other answer is "open"; no answer is "none".
site_state() {
  answer=$(ask "$1" direct)
  case "${answer%% *}" in
    '' | 000 | *[!0-9]*) answer=$(ask "$1") ;;
  esac
  code=${answer%% *}
  case "$code" in
    '' | 000 | *[!0-9]*)
      printf 'none\n'
      return 0
      ;;
  esac
  where=${answer#"$code"}
  where=${where# }
  rest=${where#https://}
  if [ "$rest" != "$where" ]; then
    site=${rest%%/*}
    case "$site" in
      *[!a-z0-9.-]*) ;;
      *.cloudflareaccess.com)
        printf 'guarded\n'
        return 0
        ;;
    esac
  fi
  printf 'open\n'
}

access_steps() {
  printf '\nSet up Cloudflare Access for the website first:\n'
  printf '  In the Cloudflare dashboard: Zero Trust, Access controls, Applications,\n'
  printf '  Create new application, Self-hosted and private.\n'
  printf '  Add public hostname: leave Subdomain empty, Domain chetana-residence.com.\n'
  printf '  Add public hostname again: Subdomain www, Domain chetana-residence.com.\n'
  printf '  Access policies: add your Tester policy. Save the application.\n'
  printf 'Then double-click Put website online.command again.\n'
}

if [ "${1:-}" = off ]; then
  take_down
  exit 0
fi
[ -t 0 ] || prm_fail "Run it in Terminal: double-click Put website online.command."
command -v npx >/dev/null 2>&1 || prm_fail "Node.js is not installed. Install Node.js 22 or newer first."
node_major=$(node -p 'process.versions.node.split(".")[0]')
[ "$node_major" -ge 22 ] || prm_fail "Node.js 22 or newer is needed (this Mac has $(node -v))."
[ -s website/site/index.html ] || prm_fail "website/site/index.html is missing. Pull first."

printf '\n1 of 3: signing in to Cloudflare...\n'
if ! wrangler whoami 2>/dev/null | grep -q "You are logged in"; then
  printf '   Your browser opens. Sign in to Cloudflare and press Allow, then come back here.\n'
  wrangler login
fi

printf '\n2 of 3: putting the website online...\n'
wrangler deploy --config "$CONFIG"

printf '\n3 of 3: checking that only allowed emails can open it...\n'
try=1
while :; do
  waiting=
  for host in $HOSTS; do
    state=$(site_state "$host")
    case "$state" in
      guarded) ;;
      open)
        printf '   https://%s opens without the Access sign-in. Taking the website down.\n' "$host"
        take_down
        access_steps
        exit 1
        ;;
      *) waiting="$waiting $host" ;;
    esac
  done
  [ -n "$waiting" ] || break
  if [ "$try" -ge "$TRIES" ]; then
    printf '   No answer yet from:%s. Taking the website down to be safe.\n' "$waiting"
    printf '   Wait a few minutes, then double-click Put website online.command again.\n'
    take_down
    exit 1
  fi
  printf '   Waiting for:%s\n' "$waiting"
  try=$((try + 1))
  sleep "$WAIT"
done

printf '\nDone. The website preview is online at https://chetana-residence.com\n'
printf 'Only the emails in your Access policy can open it.\n'
