#!/usr/bin/env bash
# Take an environment down completely, keeping its data.
#
#   ./scripts/azure/teardown.sh prod
#
# 1. archive.sh: dump the database to the archive share and verify it;
# 2. delete RESOURCE_GROUP: apps, jobs, Postgres, Key Vault, registry, logs,
#    network. The archive resource group is untouched;
# 3. purge the Key Vault, so a rebuild can reuse its name.
# Nothing is deleted unless step 1 succeeded. Bring the environment back with
# setup.sh -> restore.sh -> deploy.sh (docs/deployment.md, "Lifecycle").
set -euo pipefail
source "$(dirname "$0")/lib.sh"
[[ $# -eq 1 ]] || { echo "usage: $0 <env>" >&2; exit 2; }
load_env "$1"
source "$(dirname "$0")/archive-lib.sh"
require_archive_settings
[[ $ACR_RESOURCE_GROUP == "$RESOURCE_GROUP" ]] ||
  warn "registry $ACR_NAME is in $ACR_RESOURCE_GROUP, which teardown leaves alone"
az group show -n "$RESOURCE_GROUP" >/dev/null 2>&1 || die "$RESOURCE_GROUP does not exist; nothing to tear down"

confirm_env "archive the database, then DELETE resource group $RESOURCE_GROUP and everything in it"

log "Step 1/3: archive"
"$(dirname "$0")/archive.sh" "$ENV_NAME"

log "Step 2/3: deleting resource group $RESOURCE_GROUP (10-20 minutes)"
az group delete -n "$RESOURCE_GROUP" --yes -o none

log "Step 3/3: Key Vault $KEY_VAULT_NAME"
if [[ ${KV_PURGE_PROTECTION:-true} == true ]]; then
  warn "purge protection is on: the name stays reserved for 90 days; a rebuild before then needs 'az keyvault recover -n $KEY_VAULT_NAME'"
else
  az keyvault purge -n "$KEY_VAULT_NAME" -o none
  echo "  purged"
fi

log "Environment '$ENV_NAME' is down; its data is in $ARCHIVE_STORAGE_ACCOUNT/$ARCHIVE_SHARE"
echo "Archives: ./scripts/azure/restore.sh $ENV_NAME --list"
