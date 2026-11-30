#!/bin/sh
# Moves the four Telegram bots and the AI staff from the Mac test app to this cloud server
# (DL-286). Run it after owner-setup.sh, in your own terminal window on the server:
#
#   sudo sh /opt/prm/app/deploy/cloud/telegram-setup.sh
#
# The bots answer through the relay that "Set up Telegram test.command" put online from the Mac.
# This script:
#  1. makes this server's own office key, relay pull key and Lease check key (kept on later runs);
#  2. asks for each bot's token (not shown) and checks it with Telegram;
#  3. asks for the Claude API key of the AI staff (not shown), or Return to add it later;
#  4. asks for a Cloudflare API token (not shown, never saved), finds the relay with it and gives
#     the relay this server's keys. From then on the bots answer from this server, and the Mac
#     test app's bots stop by themselves. With the alert bot of jobs-setup.sh set, the relay also
#     gets it, to tell the Owner when this server has collected nothing for 10 minutes (DL-294);
#  5. restarts the timed jobs, which then run the bots every 10 seconds.
# To move the bots back to the Mac, run "Set up Telegram test.command" on the Mac again.
# It prints no key, token or password.
set -eu

fail() { printf '\nStopped: %s\n' "$*" >&2; exit 1; }
step() { printf '\n== %s\n' "$*"; }

here=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
[ "$(id -u)" = 0 ] || fail "run it with sudo."
[ -t 0 ] && [ -t 1 ] || fail "run it in a terminal window."
J=/etc/prm/jobs-secrets
[ -s "$J/prm_production_backup_encryption_key" ] || fail "run server-setup.sh first."
for tool in curl openssl python3; do
  command -v "$tool" >/dev/null 2>&1 || fail "$tool is missing; run server-setup.sh first."
done
# Typing shows again even if the window is closed while a secret is being pasted.
trap 'stty echo 2>/dev/null || true' EXIT INT TERM HUP
umask 077

# Saves one value as a file only the jobs (user 10001) can read. printf is built into the
# shell, so the value is never in a command line.
save() {
  printf '%s\n' "$2" > "$J/.$1.new"
  chown 10001:10001 "$J/.$1.new"
  chmod 0400 "$J/.$1.new"
  mv -f "$J/.$1.new" "$J/$1"
}

ask_hidden() {
  stty -echo
  IFS= read -r answer || answer=
  stty echo
  printf '\n'
}

# Telegram's Bot API with the token in a curl config read from standard input, never in a
# command line. $1 is the method, the rest are form fields; the token is in $bot_token.
telegram() {
  method=$1
  shift
  {
    printf 'url = "https://api.telegram.org/bot%s/%s"\n' "$bot_token" "$method"
    for field in "$@"; do
      printf 'data-urlencode = "%s"\n' "$field"
    done
  } | curl --silent --show-error --max-time 30 --config - || true
}

json() {
  # Runs a small Python reader on a JSON answer from standard input; prints its result.
  python3 -I -c "
import json, sys
try:
    answer = json.load(sys.stdin)
except Exception:
    answer = {}
$1
"
}

token_shape() {
  printf '%s' "$1" | python3 -I -c '
import re, sys
sys.exit(0 if re.fullmatch(r"[0-9]{5,16}:[A-Za-z0-9_-]{30,64}", sys.stdin.read()) else 1)
'
}

printf 'This moves the four Telegram bots and the AI staff from the Mac test app to this\n'
printf 'server. The bots then answer from here, and they stop on the Mac by themselves. To move\n'
printf 'them back later, run Set up Telegram test.command on the Mac again.\n'
printf 'Type move to continue: '
IFS= read -r choice || choice=
[ "$choice" = move ] || fail "nothing was changed."

step "1. This server's keys"
office=$J/prm_production_relay_office_private_key
if [ ! -s "$office" ]; then
  openssl genpkey -algorithm RSA -pkeyopt rsa_keygen_bits:3072 -out "$J/.office.new" 2>/dev/null
  chown 10001:10001 "$J/.office.new"
  chmod 0400 "$J/.office.new"
  mv -f "$J/.office.new" "$office"
fi
for name in prm_production_relay_pull_key prm_production_relay_link_check_key; do
  [ -s "$J/$name" ] || save "$name" "$(openssl rand -hex 32)"
done
# The public half goes to the relay; it is not a secret, and lives only while this runs.
work=$(mktemp -d)
trap 'stty echo 2>/dev/null || true; rm -rf "$work"' EXIT INT TERM HUP
openssl pkey -in "$office" -pubout -out "$work/office.pub.pem"
printf 'Done. The keys stay in %s.\n' "$J"

step "2. The bot tokens from @BotFather"
printf 'The same four bots as on the Mac. Paste each token and press Return; nothing shows while\n'
printf 'you paste. If a bot is already set here, press Return to keep it.\n'
for bot in customer tenant staff manager; do
  file=$J/prm_production_${bot}_bot_token
  name=
  if [ -s "$file" ]; then
    IFS= read -r bot_token < "$file"
    name=$(telegram getMe | json 'print(answer.get("result", {}).get("username", ""))')
  fi
  if [ -n "$name" ]; then
    printf '%s bot: @%s is set. Press Return to keep it, or paste a new token: ' "$bot" "$name"
  else
    printf '%s bot token: ' "$bot"
  fi
  ask_hidden
  bot_token=$(printf '%s' "$answer" | tr -d ' \r\n')
  unset answer
  if [ -n "$bot_token" ]; then
    token_shape "$bot_token" || fail "that does not look like a bot token; nothing was saved."
    name=$(telegram getMe | json 'print(answer.get("result", {}).get("username", ""))')
    [ -n "$name" ] || fail "Telegram did not accept the $bot bot token; nothing was saved."
    save "prm_production_${bot}_bot_token" "$bot_token"
  fi
  [ -n "$name" ] || fail "the $bot bot token is needed."
  printf '   %s bot: @%s\n' "$bot" "$name"
done
unset bot_token

step "3. The Claude API key of the AI staff"
key_file=$J/prm_production_anthropic_api_key
if [ -s "$key_file" ]; then
  printf 'Already set. Press Return to keep it, or paste a new key: '
else
  printf 'Paste the key (sk-ant-...), or press Return to add it later: '
fi
ask_hidden
api_key=$(printf '%s' "$answer" | tr -d ' \r\n')
unset answer
if [ -n "$api_key" ]; then
  case "$api_key" in
    sk-ant-*) ;;
    *) fail "that does not look like a Claude API key; nothing was saved." ;;
  esac
  case "$api_key" in
    *[!A-Za-z0-9_-]*) fail "that does not look like a Claude API key; nothing was saved." ;;
  esac
  save prm_production_anthropic_api_key "$api_key"
fi
unset api_key
if [ -s "$key_file" ]; then
  printf 'Saved. The AI staff answer from this server.\n'
else
  printf 'Not set yet. The AI staff say they have no key until you run this again with it.\n'
fi

step "4. The relay"
printf 'In Cloudflare: My Profile, API Tokens, Create Token, Create Custom Token. Name it\n'
printf 'chetana-server, add the permission Account, Workers Scripts, Edit, pick your account,\n'
printf 'then Continue and Create. Paste the token (it is not shown and not saved): '
ask_hidden
cf_token=$(printf '%s' "$answer" | tr -d ' \r\n')
unset answer
found=$(printf '%s\n' "$cf_token" | python3 -I "$here/container/relay-keys.py" find) \
  || fail "the relay was not found (the reason is in the line above)."
account=${found% *}
relay=${found#* }
printf 'The relay is %s.\n' "$relay"
# Each bot must already send its messages to that relay (Set up Telegram test.command does it).
for bot in customer tenant staff manager; do
  IFS= read -r bot_token < "$J/prm_production_${bot}_bot_token"
  hook=$(telegram getWebhookInfo | json 'print(answer.get("result", {}).get("url", ""))')
  [ "$hook" = "https://$relay/telegram/$bot" ] \
    || fail "the $bot bot does not send its messages to the relay. Run Set up Telegram test.command on the Mac first."
done
unset bot_token
set -- --account "$account" --public-key "$work/office.pub.pem" \
  --pull-key "$J/prm_production_relay_pull_key" \
  --link-key "$J/prm_production_relay_link_check_key"
# DL-294: the alert bot (jobs-setup.sh), for the relay's alert when this server stops.
alert_bot=no
if [ -s "$J/prm_production_telegram_bot_token" ] && [ -s "$J/prm_production_telegram_chat_ids" ]; then
  set -- "$@" --alert-token "$J/prm_production_telegram_bot_token" \
    --alert-chats "$J/prm_production_telegram_chat_ids"
  alert_bot=yes
fi
printf '%s\n' "$cf_token" | python3 -I "$here/container/relay-keys.py" put "$@" \
  || fail "the relay did not take this server's keys (the reason is in the line above). Run this again."
unset cf_token
# Saving the relay address turns the bots on here when the timed jobs start again.
save prm_production_relay_host "$relay"
printf 'The relay now works with this server. You can delete the chetana-server token in\n'
printf 'Cloudflare now; it is needed again only to move the bots back here later.\n'
if [ "$alert_bot" = yes ]; then
  printf 'If this server stops collecting messages for 10 minutes, the relay tells you by the\n'
  printf 'alert bot.\n'
else
  printf 'The alert bot is not set up yet: run jobs-setup.sh, then this again, so the relay can\n'
  printf 'tell you when this server stops.\n'
fi

step "5. Restarting the timed jobs"
sh "$here/compose.sh" up -d --force-recreate jobs
printf '\nDone. Send the word ping to each bot in Telegram; within 3 minutes each one answers.\n'
printf 'The Mac test app stops its own bots by itself.\n'
