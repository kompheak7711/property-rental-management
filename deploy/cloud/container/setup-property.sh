#!/bin/sh
# Sets up the one Property and its billing helper on the cloud server, once, after the first Owner
# account (as scripts/local/setup-property.sh on the Mac). deploy/cloud/owner-setup.sh runs it with
# "docker compose run --rm property-setup". Running it again changes nothing. DL-285.
set -eu
. /opt/prm/common.sh
IFS= read -r APP_DATABASE_URL < "$PRM_SECRETS/runtime_database_url"
export APP_DATABASE_URL
cd /home/app
python3 -m property_rental.property_setup_cli --name "CHETANA Residence"
# The service actor the timed jobs run the billing worker as (DL-285).
python3 -m property_rental.billing_helper_cli
