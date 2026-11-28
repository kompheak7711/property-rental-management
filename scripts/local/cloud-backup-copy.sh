#!/bin/sh
# The Mac mini's own copy of the cloud server's backups (DL-286).
#
#   sh scripts/local/cloud-backup-copy.sh setup   (double-click "Copy cloud backups.command")
#   sh scripts/local/cloud-backup-copy.sh run     (every night at 23:00, by itself)
#
# setup asks once for the Spaces bucket name and a READ-ONLY access key made for this Mac (the
# secret is not shown), copies the backups now, and sets the Mac to copy them again every night
# at 23:00 (a macOS LaunchAgent; the Mac must be on and signed in). run downloads the nightly and
# weekly copies the Mac does not have yet into .local/cloud-backups, checked against their
# manifests, and keeps them as long as the cloud does (30 days daily, 12 months weekly). The
# copies stay sealed: they open only with the backup key in the Owner's password manager.
# Nothing secret is printed or put in a command line; the log is .local/cloud-backup-copy.log.
set -eu
. "$(dirname -- "$0")/common.sh"

KEYS="$PRM_LOCAL/cloud-backups-key"
COPIES="$PRM_LOCAL/cloud-backups"
LOG="$PRM_LOCAL/cloud-backup-copy.log"
LABEL=com.chetana.cloud-backup-copy
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
umask 077

copy_now() {
  [ -s "$KEYS/bucket" ] || prm_fail "Run Copy cloud backups.command first."
  command -v uv >/dev/null 2>&1 || prm_fail "uv is not on your PATH."
  cd "$PRM_ROOT/backend"
  uv run --quiet property-rental-cloud-backup-pull --key-folder "$KEYS" --into "$COPIES"
}

case "${1:-}" in
  run)
    printf '%s ' "$(date '+%Y-%m-%d %H:%M')"
    copy_now
    ;;
  setup)
    [ -t 0 ] && [ -t 1 ] || prm_fail "Run it in Terminal (double-click Copy cloud backups.command)."
    trap 'stty echo 2>/dev/null || true' EXIT INT TERM HUP
    mkdir -p "$KEYS" "$COPIES"
    chmod 700 "$KEYS" "$COPIES"
    printf '\n1 of 3: the read-only Spaces key for this Mac.\n'
    if [ -s "$KEYS/bucket" ]; then
      printf '   Already set. Press Return to keep it, or type new to change it: '
      IFS= read -r choice || choice=
    else
      choice=new
    fi
    if [ "$choice" = new ]; then
      printf '   In DigitalOcean: Spaces Object Storage, Access Keys, Create Access Key, limited to\n'
      printf '   the backup bucket with the permission Read (only read). Name it "Mac mini".\n'
      printf '   Bucket name: '
      IFS= read -r bucket || bucket=
      case "$bucket" in
        ''|-*|*-|.*|*.|*..*|*[!a-z0-9.-]*) prm_fail "That is not a bucket name." ;;
      esac
      printf '   Access key (the shorter one): '
      IFS= read -r key_id || key_id=
      case "$key_id" in
        ''|*[!A-Za-z0-9]*) prm_fail "That does not look like an access key; nothing was saved." ;;
      esac
      printf '   Secret key (it is not shown): '
      stty -echo
      IFS= read -r secret || secret=
      stty echo
      printf '\n'
      case "$secret" in
        ''|*[!A-Za-z0-9+/=]*) prm_fail "That does not look like a secret key; nothing was saved." ;;
      esac
      # printf is built into the shell, so the secret is never in a command line.
      printf '%s\n' "$bucket" > "$KEYS/bucket"
      printf '%s\n' "$key_id" > "$KEYS/access_key_id"
      printf '%s\n' "$secret" > "$KEYS/secret_access_key"
      secret=
      chmod 600 "$KEYS/bucket" "$KEYS/access_key_id" "$KEYS/secret_access_key"
    fi

    printf '\n2 of 3: copying the backups now...\n'
    if (copy_now); then
      printf '   Done. The copies are in .local/cloud-backups.\n'
    else
      prm_fail "The copy failed (the code is in the line above). Check the bucket name and the key, then run this again."
    fi

    printf '\n3 of 3: copying again every night at 23:00...\n'
    mkdir -p "$HOME/Library/LaunchAgents"
    uv_folder=$(dirname -- "$(command -v uv)")
    cat > "$PLIST" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>$LABEL</string>
  <key>ProgramArguments</key>
  <array>
    <string>/bin/sh</string>
    <string>$PRM_ROOT/scripts/local/cloud-backup-copy.sh</string>
    <string>run</string>
  </array>
  <key>EnvironmentVariables</key>
  <dict>
    <key>PATH</key><string>$uv_folder:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin</string>
  </dict>
  <key>StartCalendarInterval</key>
  <dict><key>Hour</key><integer>23</integer><key>Minute</key><integer>0</integer></dict>
  <key>StandardOutPath</key><string>$LOG</string>
  <key>StandardErrorPath</key><string>$LOG</string>
</dict>
</plist>
PLIST
    chmod 644 "$PLIST"
    launchctl bootout "gui/$(id -u)/$LABEL" 2>/dev/null || true
    launchctl bootstrap "gui/$(id -u)" "$PLIST"
    printf '   Done. The Mac copies the cloud backups every night at 23:00 while it is on.\n'
    printf '   The log is .local/cloud-backup-copy.log.\n'
    ;;
  *)
    prm_fail "Use: sh scripts/local/cloud-backup-copy.sh setup (or run)"
    ;;
esac
