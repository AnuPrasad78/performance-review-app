#!/usr/bin/env bash
# Cost budget and, optionally, metric alerts for one environment.
# Idempotent: re-run any time to apply changes from deploy/<env>.env.
#
#   ./scripts/azure/monitor.sh dev
#
# Reads from deploy/<env>.env:
#   ALERT_EMAILS    space-separated recipients (required)
#   BUDGET_MONTHLY  monthly budget on the resource group, billing currency
#                   (INR); emails at 80% actual and 100% forecast
#   METRIC_ALERTS   true = action group + alerts (web/api down, 5xx, restart
#                   loops, Postgres down/CPU/memory/storage). Leave false while
#                   the apps scale to zero: "down" would fire whenever idle.
set -euo pipefail
source "$(dirname "$0")/lib.sh"

[[ $# -eq 1 ]] || { echo "usage: $0 <env>" >&2; exit 2; }
load_env "$1"
[[ -n ${ALERT_EMAILS:-} ]] || die "set ALERT_EMAILS in $CONFIG"
read -r -a emails <<<"$ALERT_EMAILS"

# ---- metric alerts -----------------------------------------------------------
if [[ ${METRIC_ALERTS:-false} == true ]]; then
  AG_NAME="ag-perfreview-$ENV_NAME"
  log "Action group $AG_NAME -> ${emails[*]}"
  receivers=(); i=0
  for email in "${emails[@]}"; do
    i=$((i + 1)); receivers+=(--action email "owner$i" "$email")
  done
  az monitor action-group create -g "$RESOURCE_GROUP" -n "$AG_NAME" \
    --short-name "perfrev$ENV_NAME" "${receivers[@]}" -o none
  AG_ID=$(az monitor action-group show -g "$RESOURCE_GROUP" -n "$AG_NAME" --query id -o tsv)

  API_ID=$(az containerapp show -n "$API_APP_NAME" -g "$RESOURCE_GROUP" --query id -o tsv)
  WEB_ID=$(az containerapp show -n "$WEB_APP_NAME" -g "$RESOURCE_GROUP" --query id -o tsv)
  PG_ID=$(az postgres flexible-server show -n "$POSTGRES_SERVER_NAME" -g "$RESOURCE_GROUP" --query id -o tsv)
  [[ -n $API_ID && -n $WEB_ID && -n $PG_ID ]] || die "run ./scripts/azure/setup.sh $ENV_NAME first"

  # alert <name> <scope> <severity> <window> <condition> <description>
  alert() {
    az monitor metrics alert create -g "$RESOURCE_GROUP" -n "perfreview-$ENV_NAME-$1" \
      --scopes "$2" --severity "$3" --window-size "$4" --evaluation-frequency 1m \
      --condition "$5" --description "$6" --action "$AG_ID" -o none
    echo "  perfreview-$ENV_NAME-$1"
  }
  log "Metric alerts"
  alert web-down     "$WEB_ID" 1 5m  "max Replicas < 1" \
    "No running web replica: the portal is unreachable"
  alert api-down     "$API_ID" 1 5m  "max Replicas < 1" \
    "No running api replica: every /api call fails"
  alert api-5xx      "$API_ID" 2 5m  "total Requests > 10 where statusCodeCategory includes 5xx" \
    "More than 10 api server errors in 5 minutes"
  alert api-restarts "$API_ID" 2 15m "total RestartCount > 2" \
    "api replica restart loop (failing probes or crashes)"
  alert web-restarts "$WEB_ID" 2 15m "total RestartCount > 2" \
    "web replica restart loop (failing probes or crashes)"
  alert pg-down      "$PG_ID"  1 5m  "min is_db_alive < 1" \
    "Postgres is not accepting connections"
  alert pg-cpu       "$PG_ID"  3 15m "avg cpu_percent > 80" \
    "Postgres CPU above 80% for 15 minutes (Burstable credits drain)"
  alert pg-memory    "$PG_ID"  3 15m "avg memory_percent > 90" \
    "Postgres memory above 90% for 15 minutes"
  alert pg-storage   "$PG_ID"  2 15m "avg storage_percent > 80" \
    "Postgres storage above 80%"
fi

# ---- budget ------------------------------------------------------------------
if [[ -n ${BUDGET_MONTHLY:-} ]]; then
  BUDGET_NAME="budget-perfreview-$ENV_NAME"
  log "Monthly budget $BUDGET_MONTHLY on $RESOURCE_GROUP"
  budget_url="https://management.azure.com/subscriptions/$SUBSCRIPTION_ID/resourceGroups/$RESOURCE_GROUP/providers/Microsoft.Consumption/budgets/$BUDGET_NAME?api-version=2023-05-01"
  # Azure refuses to change an existing budget's start date.
  start=$(az rest --method get --url "$budget_url" \
    --query properties.timePeriod.startDate -o tsv 2>/dev/null | cut -c1-10 || true)
  start=${start:-$(date -u +%Y-%m-01)}
  contacts=$(printf '"%s",' "${emails[@]}"); contacts="[${contacts%,}]"
  notification() {
    printf '{"enabled":true,"operator":"GreaterThan","threshold":%s,"thresholdType":"%s","contactEmails":%s}' \
      "$2" "$1" "$contacts"
  }
  body=$(printf '{"properties":{"category":"Cost","amount":%s,"timeGrain":"Monthly","timePeriod":{"startDate":"%sT00:00:00Z"},"notifications":{"actual80":%s,"forecast100":%s}}}' \
    "$BUDGET_MONTHLY" "$start" "$(notification Actual 80)" "$(notification Forecasted 100)")
  az rest --method put -o none --body "$body" --url "$budget_url"
  echo "  $BUDGET_NAME: 80% actual, 100% forecast -> ${emails[*]}"
fi

log "Monitoring for '$ENV_NAME' is set up"
