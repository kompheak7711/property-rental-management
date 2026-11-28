#!/bin/sh
# Puts one merged version of the app on the cloud server (DL-287). Only
# /usr/local/sbin/prm-cloud-update starts it (the "Update cloud" job in GitHub, after the Owner
# taps Approve), as root, from the live version's folder, as a systemd unit of its own so a lost
# connection cannot stop it half way. Nobody types it.
#
#   update.sh <40-character commit>
#
# The steps (DEPLOY-054), and what happens when one fails:
#  1. Get the commit from GitHub and check it is on implementation/foundation (merged).
#     Fails: nothing is changed.
#  2. Build the new version's images next to the running ones; the app keeps working.
#     Fails: nothing is changed.
#  3. Stop the API and the timed jobs, then make a backup with the running version.
#     Fails: the running version starts again; nothing is changed.
#  4. Start the new version: its database steps (migrations) run first, then the API, the
#     screens, the tunnel and the timed jobs. Then check that the app answers, with the new
#     version, through the screens.
#     Fails: the old version starts again from its own folder and images (DEPLOY-055) and the
#     Owner gets an alert. The database is never put back by itself (DEPLOY-038): database steps
#     only add things, so the old version runs on them, and the backup from step 3 is kept.
#  5. Keep the old version as "previous" and remove older ones.
# Only one update runs at a time. The result is in /var/lib/prm/updates/last-result.
set -eu

commit=${1:-}
case "$commit" in
  *[!0-9a-f]*|'') printf 'Give the full 40-character commit id.\n' >&2; exit 2 ;;
esac
[ ${#commit} -eq 40 ] || { printf 'Give the full 40-character commit id.\n' >&2; exit 2; }

# The PRM_ settings exist for the tests; on the server the defaults are used.
ROOT=${PRM_ROOT:-/opt/prm}
ETC=${PRM_ETC:-/etc/prm}
STATE=${PRM_UPDATE_STATE:-/var/lib/prm/updates}
WAIT_SECONDS=${PRM_UPDATE_WAIT_SECONDS:-300}
BRANCH=implementation/foundation
REPO=$ROOT/repo.git
RELEASES=$ROOT/releases
APP=$ROOT/app
ENV_FILE=$ETC/cloud.env
J=$ETC/jobs-secrets
PREFIX='CHETANA Residence Management:'
# Every service of the app but the one-time migrate step and the set-up tools.
SERVICES='postgres restore-test-db api web cloudflared jobs'

stage=start
stopped=no
finished=no
new_tag=$(printf '%.12s' "$commit")

say() { printf '%s  %s\n' "$(date -u +%H:%M:%S)" "$*"; }
step() { printf '\n%s  == %s\n' "$(date -u +%H:%M:%S)" "$*"; }

# docker compose for one version: $1 the version's folder, $2 its settings file.
dc() {
  dc_folder=$1
  dc_env=$2
  shift 2
  docker compose --env-file "$dc_env" --project-directory "$dc_folder/deploy/cloud" \
    -f "$dc_folder/deploy/cloud/compose.yaml" "$@"
}

setting() {
  # $1 the name, $2 the settings file: prints the value, or nothing.
  sed -n "s/^$1=//p" "$2" 2>/dev/null | tail -n 1
}

# The Owner's alert bot from jobs-setup.sh (DL-285). The token goes to curl in a configuration on
# standard input, never in a command line. No bot set up: nothing is sent.
alert() {
  if [ ! -s "$J/prm_production_telegram_bot_token" ] || [ ! -s "$J/prm_production_telegram_chat_ids" ]; then
    say "No alert bot is set up, so no alert was sent."
    return 0
  fi
  chat=$(python3 -I -c 'import json, sys; print(json.load(open(sys.argv[1])).get("owner", ""))' \
    "$J/prm_production_telegram_chat_ids" 2>/dev/null) || chat=
  case "$chat" in
    ''|*[!0-9-]*) say "The Owner's chat is not set, so no alert was sent."; return 0 ;;
  esac
  token=
  IFS= read -r token < "$J/prm_production_telegram_bot_token" || true
  text=$(printf '%s %s' "$PREFIX" "$1" | tr '"\\' "''")
  {
    printf 'url = "https://api.telegram.org/bot%s/sendMessage"\n' "$token"
    printf 'data-urlencode = "chat_id=%s"\n' "$chat"
    printf 'data-urlencode = "text=%s"\n' "$text"
  } | curl --silent --show-error --max-time 30 --output /dev/null --config - \
    || say "The alert could not be sent."
  token=
}

live_id() { basename "$(readlink -f "$APP")"; }

write_result() {
  install -d -m 0700 "$STATE"
  {
    printf 'result=%s\n' "$1"
    printf 'stage=%s\n' "$stage"
    printf 'commit=%s\n' "$commit"
    printf 'live=%s\n' "$(live_id)"
    printf 'at=%s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)"
  } > "$STATE/last-result.new"
  mv -f "$STATE/last-result.new" "$STATE/last-result"
}

# $1 the result (ok, failed, rolled_back, down); $2 the Owner's alert (not for ok).
finish() {
  finished=yes
  write_result "$1"
  [ "$1" = ok ] || alert "$2"
  say "Result: $1"
  [ "$1" = ok ] && exit 0
  exit 1
}

# Waits until the app answers through the screens with version $3 (the API's own health
# answer), at most WAIT_SECONDS. $1 and $2 as for dc.
app_answers() {
  tries=$((WAIT_SECONDS / 5))
  [ "$tries" -ge 1 ] || tries=1
  while :; do
    if dc "$1" "$2" exec -T api python3 -c '
import json, sys, urllib.request
for path in ("/", "/api/v1/health/ready"):
    urllib.request.urlopen("http://web:8080" + path, timeout=5).read()
live = json.load(urllib.request.urlopen("http://web:8080/api/v1/health/live", timeout=5))
sys.exit(0 if live.get("version") == sys.argv[1] else 3)
' "$3" >/dev/null 2>&1; then
      return 0
    fi
    tries=$((tries - 1))
    [ "$tries" -gt 0 ] || return 1
    sleep 5
  done
}

# The running version again, from its own folder and images. No migrate step: the old version's
# migrations are already in the database, and a newer database step must not stop it.
start_old() {
  # shellcheck disable=SC2086 # the service names are words on purpose
  dc "$old_dir" "$ENV_FILE" up -d --no-build --no-deps $SERVICES \
    && app_answers "$old_dir" "$ENV_FILE" "$old_version"
}

db_revision() {
  dc "$old_dir" "$ENV_FILE" exec -T postgres psql -U prm_admin -d prm -tAc \
    "SELECT string_agg(version_num, ',' ORDER BY version_num) FROM public.alembic_version" \
    2>/dev/null || printf 'unknown'
}

# Any stop this script did not plan for: the running version starts again if it was stopped.
on_exit() {
  code=$?
  [ "$finished" = yes ] && exit "$code"
  trap - EXIT
  if [ "$stopped" = yes ]; then
    say "Stopped unexpectedly: starting the old version again."
    start_old || true
  fi
  write_result failed
  alert "the cloud update to version $new_tag stopped unexpectedly at the $stage step. Claude will look at it."
  exit "$code"
}

install -d -m 0700 "$STATE"
exec 9>"$STATE/.lock"
if ! flock -n 9; then
  say "Another update is running; this one did not start."
  exit 3
fi
trap on_exit EXIT

if [ ! -L "$APP" ] || [ ! -d "$REPO" ]; then
  finish failed "the cloud update to version $new_tag did not start: update-setup.sh has not been run on the server. Nothing was changed."
fi
old_dir=$(readlink -f "$APP")
old_id=$(basename "$old_dir")
old_tag=$(setting PRM_IMAGE_TAG "$ENV_FILE")
old_tag=${old_tag:-cloud}
old_version=$(setting PRM_BUILD_VERSION "$ENV_FILE")
old_version=${old_version:-cloud}

if [ "$old_id" = "$commit" ]; then
  say "Version $new_tag is already live; nothing to do."
  stage=done
  finish ok
fi

stage=fetch
step "1. Get version $new_tag from GitHub"
if ! git -C "$REPO" fetch --quiet origin "+refs/heads/$BRANCH:refs/remotes/origin/$BRANCH"; then
  finish failed "the cloud update to version $new_tag stopped: the server could not get the code from GitHub. Nothing was changed."
fi
if ! git -C "$REPO" merge-base --is-ancestor "$commit" "refs/remotes/origin/$BRANCH" 2>/dev/null; then
  finish failed "the cloud update to version $new_tag stopped: that version is not merged into $BRANCH. Nothing was changed."
fi
new_dir=$RELEASES/$commit
if [ ! -d "$new_dir" ]; then
  rm -rf "$new_dir.part"
  mkdir -p "$new_dir.part"
  git -C "$REPO" archive --format=tar "$commit" | tar -x -C "$new_dir.part"
  mv "$new_dir.part" "$new_dir"
fi
if [ ! -f "$new_dir/deploy/cloud/compose.yaml" ] || [ ! -f "$new_dir/deploy/cloud/update.sh" ]; then
  finish failed "the cloud update to version $new_tag stopped: that version has no cloud server files. Nothing was changed."
fi
new_env=$STATE/cloud.env.$new_tag
{
  grep -v -E '^PRM_(IMAGE_TAG|BUILD_VERSION)=' "$ENV_FILE" || true
  printf 'PRM_IMAGE_TAG=%s\nPRM_BUILD_VERSION=%s\n' "$new_tag" "$new_tag"
} > "$new_env"
chmod 0644 "$new_env"
say "Live now: $old_id (images $old_tag). New: $commit (images $new_tag)."

stage=build
step "2. Build the new version (the app keeps working; this takes about 10 minutes)"
if ! dc "$new_dir" "$new_env" build --pull api jobs web; then
  finish failed "the cloud update to version $new_tag stopped: the new version could not be built. Nothing was changed; the app works as before."
fi

stage=backup
step "3. Stop the API and the timed jobs, and make a backup"
stopped=yes
if ! dc "$old_dir" "$ENV_FILE" stop jobs api; then
  start_old || true
  stopped=no
  finish failed "the cloud update to version $new_tag stopped: the app could not be stopped for the backup. The old version runs; nothing was changed."
fi
if ! dc "$old_dir" "$ENV_FILE" run --rm --no-deps -T jobs \
  property-rental-backup --config /opt/prm/operations.json --pg-bin /usr/lib/postgresql/17/bin run; then
  if start_old; then
    stopped=no
    finish failed "the cloud update to version $new_tag stopped: the backup before the update failed. The old version runs again; nothing was changed."
  fi
  stopped=no
  finish down "the cloud update to version $new_tag stopped at the backup, and the old version did not start again. The app is DOWN. Tell Claude now."
fi
revision_before=$(db_revision)
say "Database steps before: $revision_before"

stage=switch
step "4. Start the new version (database steps first)"
if dc "$new_dir" "$new_env" up -d --no-build && app_answers "$new_dir" "$new_env" "$new_tag"; then
  stopped=no
else
  stage=rollback
  step "The new version did not answer: starting the old version again"
  dc "$new_dir" "$new_env" logs --no-color --tail 40 migrate api 2>&1 || true
  revision_after=$(db_revision)
  if start_old; then
    stopped=no
    note=
    if [ "$revision_after" != "$revision_before" ]; then
      note=" The new version's database steps stay (they only add things)."
    fi
    finish rolled_back "the new version $new_tag did not start, so the old version ($old_version) runs again.$note Claude will look at it."
  fi
  stopped=no
  finish down "the cloud update to version $new_tag failed and the old version did not start again. The app is DOWN. Tell Claude now. The backup from before the update is kept."
fi

# The new version is live: remember it for compose.sh, a restart and the next update.
mv -f "$new_env" "$ENV_FILE"
ln -sfn "releases/$commit" "$ROOT/app.new"
mv -T "$ROOT/app.new" "$APP"
printf 'id=%s\ntag=%s\n' "$old_id" "$old_tag" > "$STATE/previous"
say "Version $new_tag is live."

stage=tidy
step "5. Keep the previous version ($old_id), remove older ones"
for folder in "$RELEASES"/*; do
  [ -d "$folder" ] || continue
  name=$(basename "$folder")
  if [ "$name" != "$commit" ] && [ "$name" != "$old_id" ]; then
    rm -rf "$folder"
  fi
done
for image in chetana-api chetana-jobs chetana-web; do
  for tag in $(docker image ls --format '{{.Tag}}' "$image" 2>/dev/null); do
    if [ "$tag" != "$new_tag" ] && [ "$tag" != "$old_tag" ]; then
      docker image rm "$image:$tag" >/dev/null 2>&1 || true
    fi
  done
done
docker image prune -f >/dev/null 2>&1 || true
docker builder prune -f --filter until=168h >/dev/null 2>&1 || true
for log in $(ls -1t "$STATE"/*.log 2>/dev/null | tail -n +21); do
  rm -f "$log"
done

stage=done
finish ok
