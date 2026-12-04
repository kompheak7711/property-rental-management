#!/bin/sh
# Starts the API on the cloud server (as scripts/local/start-api.sh on the Mac): root opens the
# key, the API runs as user 10001 with the key on descriptor 4 and APP_ENVIRONMENT=production.
set -eu
. /opt/prm/common.sh
if [ "${1:-}" != "--inner" ]; then
  [ "$(id -u)" = 0 ] || prm_fail "start-api.sh starts as root."
  prm_origin >/dev/null
  prm_with_key /bin/sh /opt/prm/start-api.sh --inner
fi

[ "${PRM_PROTECTED_KEY_FD:-}" = 4 ] || prm_fail "Start it without --inner."
IFS= read -r APP_DATABASE_URL < "$PRM_SECRETS/runtime_database_url"
IFS= read -r APP_FINANCIAL_DATABASE_URL < "$PRM_SECRETS/financial_database_url"
APP_ENVIRONMENT=production
APP_TOTP_KEY_FILE=/dev/fd/4
APP_PASSWORD_BLOCKLIST_FILE=$PRM_BLOCKLIST
APP_ALLOWED_BROWSER_ORIGIN=$(prm_origin)
# Employee documents, card photos and inspection signatures stay on the server, in host folders
# that compose.yaml mounts (/var/lib/prm, owned by user 10001, mode 0700).
APP_HR_FILES_DIRECTORY=/var/lib/prm/hr-files
APP_INSPECTION_FILES_DIRECTORY=/var/lib/prm/inspection-files
APP_OPERATIONS_STATUS_DIRECTORY=/var/lib/prm/status
APP_LEDGER_POSTING_MAX_AGE_MINUTES=10
# DL-276: on the cloud every account needs the 6-digit sign-in code (Staff too).
APP_EVERY_ACCOUNT_NEEDS_SIGN_IN_CODE=true
export APP_DATABASE_URL APP_FINANCIAL_DATABASE_URL APP_ENVIRONMENT APP_TOTP_KEY_FILE \
  APP_EVERY_ACCOUNT_NEEDS_SIGN_IN_CODE
export APP_PASSWORD_BLOCKLIST_FILE APP_ALLOWED_BROWSER_ORIGIN APP_HR_FILES_DIRECTORY \
  APP_INSPECTION_FILES_DIRECTORY APP_OPERATIONS_STATUS_DIRECTORY APP_LEDGER_POSTING_MAX_AGE_MINUTES
# ABA PayWay (the riel rate, DL-181/DL-228), only when its files are on the server.
if [ -s "$PRM_SECRETS/aba_merchant_id" ] && [ -s "$PRM_SECRETS/aba_api_key" ]; then
  APP_ABA_PAYWAY_HOST=checkout.payway.com.kh
  [ -s "$PRM_SECRETS/aba_payway_host" ] && IFS= read -r APP_ABA_PAYWAY_HOST < "$PRM_SECRETS/aba_payway_host"
  APP_ABA_PAYWAY_MERCHANT_ID_FILE="$PRM_SECRETS/aba_merchant_id"
  APP_ABA_PAYWAY_API_KEY_FILE="$PRM_SECRETS/aba_api_key"
  export APP_ABA_PAYWAY_HOST APP_ABA_PAYWAY_MERCHANT_ID_FILE APP_ABA_PAYWAY_API_KEY_FILE
fi
printf 'API for %s.\n' "$APP_ALLOWED_BROWSER_ORIGIN"
cd /home/app
# The API has no published port. Only the screen server (Caddy) reaches it, on the internal
# Docker network, and Caddy sets X-Forwarded-For to the one visitor address that Cloudflare
# gives (Cf-Connecting-Ip), so the forwarded address is trusted from any peer there.
exec uvicorn property_rental.app:app --host 0.0.0.0 --port 8000 --no-access-log \
  --proxy-headers --forwarded-allow-ips '*'
