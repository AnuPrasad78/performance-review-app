#!/usr/bin/env bash
# Resume an environment paused by pause.sh, then wait until it serves.
#
#   ./scripts/azure/resume.sh dev
set -euo pipefail
source "$(dirname "$0")/lib.sh"
[[ $# -eq 1 ]] || { echo "usage: $0 <env>" >&2; exit 2; }
load_env "$1"

state=$(az postgres flexible-server show -g "$RESOURCE_GROUP" -n "$POSTGRES_SERVER_NAME" --query state -o tsv)
if [[ $state != Ready ]]; then
  log "Starting Postgres $POSTGRES_SERVER_NAME ($state)"
  az postgres flexible-server start -g "$RESOURCE_GROUP" -n "$POSTGRES_SERVER_NAME" -o none
fi
# api first, so the web app never proxies to a stopped api.
for app in "$API_APP_NAME" "$WEB_APP_NAME"; do
  log "Starting $app"
  set_app_running "$app" start
done
FQDN=$(app_fqdn "$WEB_APP_NAME")
log "Checking https://$FQDN/api/ready"
wait_until_ready "$FQDN" || die "not ready after 5 minutes; check the api logs"
log "Environment '$ENV_NAME' is running: https://$FQDN"
