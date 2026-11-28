#!/bin/sh
# Sets up the backup copies to DigitalOcean Spaces and the Telegram alerts to the Owner on the
# cloud server (DL-285). Run it after server-setup.sh, in your own terminal window on the server:
#
#   sudo sh /opt/prm/app/deploy/cloud/jobs-setup.sh
#
# It asks for:
#  1. the Spaces bucket name, its access key and its secret key (the secret is not shown), then
#     makes one small test copy to check them;
#  2. the token of a NEW Telegram bot made for alerts (not shown); you send that bot a message
#     from your phone and it finds your chat by itself, then sends you a test message;
#  3. whether to show the backup key once, so you can save it in your password manager.
# Running it again keeps what is already there unless you type "new". It prints no key, token or
# password except the backup key in step 3, and only when you ask for it.
set -eu

fail() { printf '\nStopped: %s\n' "$*" >&2; exit 1; }
step() { printf '\n== %s\n' "$*"; }

here=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
[ "$(id -u)" = 0 ] || fail "run it with sudo."
[ -t 0 ] && [ -t 1 ] || fail "run it in a terminal window."
J=/etc/prm/jobs-secrets
[ -s "$J/prm_production_backup_encryption_key" ] || fail "run server-setup.sh first."
command -v curl >/dev/null 2>&1 || fail "curl is missing; run server-setup.sh first."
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

keep_or_new() {
  # $1: what is set. Returns 0 to keep it.
  printf '%s is already set up. Press Return to keep it, or type new to change it: ' "$1"
  IFS= read -r choice || choice=
  [ "$choice" != new ]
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

step "1. Backup copies to DigitalOcean Spaces"
if [ -s "$J/prm_production_spaces_bucket" ] && keep_or_new "Spaces"; then
  printf 'Kept.\n'
else
  printf 'In DigitalOcean: Spaces Object Storage, a bucket in Singapore (SGP1), and an access key\n'
  printf 'limited to that bucket with Read/Write/Delete.\n'
  printf 'Bucket name: '
  IFS= read -r bucket || bucket=
  case "$bucket" in
    ''|-*|*-|.*|*.|*..*|*[!a-z0-9.-]*) fail "'$bucket' is not a bucket name (lower-case letters, digits, dots, hyphens)." ;;
  esac
  [ ${#bucket} -ge 3 ] && [ ${#bucket} -le 63 ] || fail "a bucket name has 3 to 63 characters."
  printf 'Access key (the shorter one, shown in the list): '
  IFS= read -r key_id || key_id=
  case "$key_id" in
    ''|*[!A-Za-z0-9]*) fail "that does not look like an access key; nothing was saved." ;;
  esac
  printf 'Secret key (shown once when the key was made; it is not shown here): '
  ask_hidden
  case "$answer" in
    ''|*[!A-Za-z0-9+/=]*) fail "that does not look like a secret key; nothing was saved." ;;
  esac
  save prm_production_spaces_bucket "$bucket"
  save prm_production_spaces_access_key_id "$key_id"
  save prm_production_spaces_secret_access_key "$answer"
  unset answer
fi
printf 'Checking with one small test copy...\n'
if sh "$here/compose.sh" run --rm --no-deps jobs \
  property-rental-backup --config /opt/prm/operations.json cloud-check; then
  printf 'Spaces works.\n'
else
  fail "the Spaces check failed (the code is in the line above). Check the bucket name, that it is in Singapore (SGP1), and the two keys, then run this again."
fi

step "2. Telegram alerts to the Owner"
token_file=$J/prm_production_telegram_bot_token
chats_file=$J/prm_production_telegram_chat_ids
if [ -s "$token_file" ] && [ -s "$chats_file" ] && keep_or_new "Telegram alerts"; then
  printf 'Kept.\n'
else
  printf 'In Telegram, open @BotFather, send /newbot and make a NEW bot only for alerts\n'
  printf '(not one of the four app bots). Paste its token (it is not shown): '
  ask_hidden
  bot_token=$(printf '%s' "$answer" | tr -d ' \r\n')
  unset answer
  printf '%s' "$bot_token" | python3 -I -c '
import re, sys
sys.exit(0 if re.fullmatch(r"[0-9]{5,16}:[A-Za-z0-9_-]{30,64}", sys.stdin.read()) else 1)
' || fail "that does not look like a bot token; nothing was saved."
  name=$(telegram getMe | json 'print(answer.get("result", {}).get("username", ""))')
  [ -n "$name" ] || fail "Telegram did not accept that token; nothing was saved."
  printf 'On the Owner'"'"'s phone, open @%s in Telegram and press Start (or send "hi").\n' "$name"
  printf 'Then press Return here: '
  IFS= read -r _ || true
  chat=
  tries=0
  while [ -z "$chat" ] && [ "$tries" -lt 12 ]; do
    tries=$((tries + 1))
    chat=$(telegram getUpdates "timeout=5" | json '
if answer.get("ok") is not True:
    print("busy" if answer.get("error_code") == 409 else "")
    sys.exit()
chats = {
    str(item["message"]["chat"]["id"])
    for item in answer.get("result", [])
    if isinstance(item.get("message"), dict)
    and item["message"].get("chat", {}).get("type") == "private"
}
print(chats.pop() if len(chats) == 1 else ("many" if chats else ""))
')
    [ -n "$chat" ] || sleep 5
  done
  case "$chat" in
    '') fail "no message reached @$name in one minute. Send it a message and run this again." ;;
    busy) fail "@$name is used by something else (a relay). Make a new bot only for alerts." ;;
    many) fail "more than one person wrote to @$name. Make a new bot and write to it only from the Owner's phone." ;;
    *[!0-9-]*) fail "the chat number from Telegram is not usable." ;;
  esac
  save prm_production_telegram_bot_token "$bot_token"
  save prm_production_telegram_chat_ids "{\"owner\": \"$chat\"}"
  sent=$(telegram sendMessage "chat_id=$chat" \
    "text=CHETANA Residence Management: health alerts from the cloud server will come here." \
    | json 'print("yes" if answer.get("ok") is True else "")')
  [ "$sent" = yes ] || fail "the test message could not be sent; run this again."
  unset bot_token
  printf 'A test message was sent to the Owner on Telegram.\n'
fi

step "3. The backup key"
printf 'The backup copies open only with the backup key, which stays on this server. Keep a copy\n'
printf 'in your password manager as "CHETANA backup key", so a copy can be used even if this\n'
printf 'server is lost. Never send it in a chat, an email or a screenshot.\n'
printf 'Type show to show it now, or press Return to skip: '
IFS= read -r choice || choice=
if [ "$choice" = show ]; then
  printf '\n'
  cat "$J/prm_production_backup_encryption_key"
  printf '\nPress Return when it is saved; the screen is then cleared: '
  IFS= read -r _ || true
  printf '\033[3J\033[2J\033[H'
fi

step "4. Restarting the timed jobs"
sh "$here/compose.sh" up -d restore-test-db
# A new start runs a backup at once and then any copy that is due.
sh "$here/compose.sh" up -d --force-recreate jobs
printf '\nDone. A backup runs now, then the copies to Spaces. The health page in Settings shows\n'
printf 'the times; alerts come to the Owner on Telegram.\n'
