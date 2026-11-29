#!/bin/sh
# Runs the Telegram bot jobs every 10 seconds on the Mac mini test run (owner ask 07/11/2026;
# "reply is too slow" with once a minute; prm-telegram-pull.timer and prm-telegram-send.timer run
# every 10 seconds on the office server too). Since DL-219 the relay answers every message at once
# and the pull job collects the messages every 150 seconds; each run still sends what the relay
# needs (only when it changed) and the new messages. The pull job sends the Tenant helper's and the
# Front desk AI's answers at once (owner 28/11/2026: "Pay with ABA QR" was slow); the send job
# sends the rest. Each run's line in the log ends with how many seconds it took. Started by
# start-test-app.sh when "Set up Telegram test.command" has run; it stops with the test app.
# Each run is logged to .local/telegram.log; nothing secret is printed.
# When the cloud server holds the bots (DL-286: telegram-setup.sh on the server gave the relay a
# new key), the relay refuses this Mac's key and the loop stops after three refusals in a row.
# "Set up Telegram test.command" gives the relay this Mac's key again.
set -eu
. "$(dirname -- "$0")/common.sh"

TG="$PRM_LOCAL/telegram"
PRM_TELEGRAM_EVERY=10
[ -s "$TG/operations.json" ] && [ -s "$TG/jobs.env" ] || prm_fail "Run Set up Telegram test.command first."
IFS= read -r APP_DATABASE_URL < "$PRM_SECRETS/runtime_database_url"
# ABA QR payments (DL-180) are recorded with the money login, as Receive payment does.
IFS= read -r APP_FINANCIAL_DATABASE_URL < "$PRM_SECRETS/financial_database_url"
APP_HR_FILES_DIRECTORY="$PRM_LOCAL/hr-files"
# The Joint Inspection copy (DL-244) reads the two signatures from the app's folder.
APP_INSPECTION_FILES_DIRECTORY="$PRM_LOCAL/inspection-files"
export APP_DATABASE_URL APP_FINANCIAL_DATABASE_URL APP_HR_FILES_DIRECTORY \
  APP_INSPECTION_FILES_DIRECTORY
. "$TG/jobs.env"
cd "$PRM_ROOT/backend"
refused=0
while :; do
  started=$(date +%s)
  pulled=0
  uv run --quiet property-rental-telegram-pull --config "$TG/operations.json" \
    --property-id "$PRM_PROPERTY_ID" --actor-id "$PRM_TELEGRAM_ACTOR_ID" \
    "--service-actor-id=$PRM_TELEGRAM_SERVICE_ACTOR_ID" || pulled=$?
  # 3: the relay refused this Mac's key (see telegram_pull_job.RELAY_REFUSED_EXIT_CODE).
  if [ "$pulled" -eq 3 ]; then
    refused=$((refused + 1))
    if [ "$refused" -ge 3 ]; then
      printf '%s The bots answer from the cloud server now, so they stop on this Mac.\n' "$(date)"
      printf 'To bring them back to this Mac, run Set up Telegram test.command.\n'
      exit 0
    fi
  else
    refused=0
    # Nothing is sent while the relay refuses this Mac: the bots belong to the cloud then.
    uv run --quiet property-rental-telegram-send --config "$TG/operations.json" \
      --property-id "$PRM_PROPERTY_ID" --actor-id "$PRM_TELEGRAM_ACTOR_ID" || true
  fi
  # Every 10 seconds, counted from the start of this run.
  rest=$((PRM_TELEGRAM_EVERY - $(date +%s) + started))
  [ "$rest" -gt 0 ] && sleep "$rest"
done
