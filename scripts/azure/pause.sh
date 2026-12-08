#!/usr/bin/env bash
# Pause an environment: stop both apps and Postgres, keep everything else.
#
#   ./scripts/azure/pause.sh dev
#   ./scripts/azure/resume.sh dev       # undo
#
# While paused, the URL does not answer and compute is not billed; storage,
# the registry and logs still are. Azure starts a stopped Postgres again by
# itself after 7 days (the apps stay stopped): for anything longer, either
# re-run this weekly or use teardown.sh.
set -euo pipefail
source "$(dirname "$0")/lib.sh"
[[ $# -eq 1 ]] || { echo "usage: $0 <env>" >&2; exit 2; }
load_env "$1"
confirm_env "stop $WEB_APP_NAME, $API_APP_NAME and Postgres $POSTGRES_SERVER_NAME (the site goes offline)"

# Front door first, so no request reaches an api that is going away.
for app in "$WEB_APP_NAME" "$API_APP_NAME"; do
  log "Stopping $app"
  set_app_running "$app" stop
done
state=$(az postgres flexible-server show -g "$RESOURCE_GROUP" -n "$POSTGRES_SERVER_NAME" --query state -o tsv)
if [[ $state == Stopped ]]; then
  log "Postgres $POSTGRES_SERVER_NAME is already stopped"
else
  log "Stopping Postgres $POSTGRES_SERVER_NAME"
  az postgres flexible-server stop -g "$RESOURCE_GROUP" -n "$POSTGRES_SERVER_NAME" -o none
fi
log "Environment '$ENV_NAME' is paused. Postgres restarts by itself on $(date -u -d '+7 days' +%Y-%m-%d) unless paused again."
