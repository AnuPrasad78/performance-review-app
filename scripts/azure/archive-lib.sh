#!/usr/bin/env bash
# shellcheck disable=SC2034  # the names defined here are used by the scripts that source this file
# Database archive helpers for archive.sh, restore.sh and teardown.sh
# (sourced after lib.sh and load_env, not run).
#
# An archive is a pg_dump custom-format file on an Azure Files share in
# $ARCHIVE_STORAGE_ACCOUNT, which lives in $ARCHIVE_RESOURCE_GROUP: outside
# the environment's resource group, so it survives a teardown.
#
# pg_dump and pg_restore run as Container Apps jobs inside the environment,
# with the share mounted at /archive. That reaches Postgres the same way the
# api does, so it works with PRIVATE_NETWORK=true, where the database has no
# public endpoint a terminal could reach.

ARCHIVE_SHARE=pg-archive
ARCHIVE_ENV_STORAGE=archive          # the share's name inside the Container Apps environment
PG_TOOLS_REPO=postgres               # imported into $ACR_NAME, so no Docker Hub pull at run time
DUMP_JOB_NAME=${MIGRATE_JOB_NAME/migrate/dbdump}
RESTORE_JOB_NAME=${MIGRATE_JOB_NAME/migrate/dbrestore}

require_archive_settings() {
  [[ -n ${ARCHIVE_RESOURCE_GROUP:-} && -n ${ARCHIVE_STORAGE_ACCOUNT:-} ]] ||
    die "set ARCHIVE_RESOURCE_GROUP and ARCHIVE_STORAGE_ACCOUNT in $CONFIG"
  [[ $ARCHIVE_RESOURCE_GROUP != "$RESOURCE_GROUP" ]] ||
    die "ARCHIVE_RESOURCE_GROUP must differ from RESOURCE_GROUP, or teardown would delete the archive"
}

archive_key() {
  az storage account keys list -g "$ARCHIVE_RESOURCE_GROUP" -n "$ARCHIVE_STORAGE_ACCOUNT" \
    --query '[0].value' -o tsv
}

# Storage account + share (idempotent). Review data is confidential: HTTPS
# only, TLS 1.2+, no anonymous access, and deleted files are kept 30 days.
ensure_archive_account() {
  [[ $(az provider show -n Microsoft.Storage --query registrationState -o tsv) == Registered ]] ||
    az provider register -n Microsoft.Storage --wait -o none
  az group show -n "$ARCHIVE_RESOURCE_GROUP" >/dev/null 2>&1 ||
    az group create -n "$ARCHIVE_RESOURCE_GROUP" -l "$LOCATION" -o none
  if ! az storage account show -g "$ARCHIVE_RESOURCE_GROUP" -n "$ARCHIVE_STORAGE_ACCOUNT" >/dev/null 2>&1; then
    az storage account create -g "$ARCHIVE_RESOURCE_GROUP" -n "$ARCHIVE_STORAGE_ACCOUNT" -l "$LOCATION" \
      --kind StorageV2 --sku Standard_ZRS --https-only true --min-tls-version TLS1_2 \
      --allow-blob-public-access false -o none
    az storage account file-service-properties update -g "$ARCHIVE_RESOURCE_GROUP" \
      -n "$ARCHIVE_STORAGE_ACCOUNT" --enable-delete-retention true --delete-retention-days 30 -o none
  fi
  az storage share-rm show -g "$ARCHIVE_RESOURCE_GROUP" --storage-account "$ARCHIVE_STORAGE_ACCOUNT" \
      -n "$ARCHIVE_SHARE" >/dev/null 2>&1 ||
    az storage share-rm create -g "$ARCHIVE_RESOURCE_GROUP" --storage-account "$ARCHIVE_STORAGE_ACCOUNT" \
      -n "$ARCHIVE_SHARE" --quota 100 -o none
}

# Everything the dump/restore jobs need inside the environment (idempotent).
ensure_archive_runtime() {
  ensure_archive_account
  az containerapp env storage set -g "$RESOURCE_GROUP" -n "$CONTAINERAPPS_ENV_NAME" \
    --storage-name "$ARCHIVE_ENV_STORAGE" --azure-file-account-name "$ARCHIVE_STORAGE_ACCOUNT" \
    --azure-file-account-key "$(archive_key)" --azure-file-share-name "$ARCHIVE_SHARE" \
    --access-mode ReadWrite -o none
  # pg_dump must be at least the server's major version.
  PG_TOOLS_TAG="${POSTGRES_VERSION:-17}-alpine"
  image_exists "$PG_TOOLS_REPO" "$PG_TOOLS_TAG" ||
    az acr import -n "$ACR_NAME" --source "docker.io/library/postgres:$PG_TOOLS_TAG" \
      --image "$PG_TOOLS_REPO:$PG_TOOLS_TAG" -o none
}

# The job's shell turns the app's SQLAlchemy URL into a libpq one:
# postgresql+asyncpg://...?ssl=verify-full -> postgresql://...?sslmode=verify-full
# with the image's CA bundle (sslrootcert=system), so the server certificate is
# still verified.
# shellcheck disable=SC2016  # expanded by the job's shell, not this one
LIBPQ_URL='url=$(printf %s "$PR_DATABASE_URL" | sed -e "s#^postgresql+asyncpg://#postgresql://#" -e "s#ssl=verify-full#sslmode=verify-full\&sslrootcert=system#")'

# Dump to <name>.partial, prove the file reads back, then rename: a file
# without .partial is always a complete, readable archive.
# shellcheck disable=SC2016
DUMP_SCRIPT='set -eu
'"$LIBPQ_URL"'
f="/archive/$ARCHIVE_NAME"
pg_dump --format=custom --no-owner --no-privileges --dbname="$url" --file="$f.partial"
pg_restore --list "$f.partial" >/dev/null
mv "$f.partial" "$f"
echo "archived $(wc -c <"$f") bytes to $ARCHIVE_NAME"'

# Restores only into an empty database, in one transaction: a failure leaves
# the database empty again, never half-restored.
# shellcheck disable=SC2016
RESTORE_SCRIPT='set -eu
'"$LIBPQ_URL"'
f="/archive/$ARCHIVE_NAME"
test -s "$f" || { echo "no archive $ARCHIVE_NAME on the share"; exit 1; }
tables=$(psql "$url" -tAc "select count(*) from information_schema.tables where table_schema = '"'"'public'"'"'")
[ "$tables" = 0 ] || { echo "refusing: the database already has $tables tables"; exit 1; }
pg_restore --no-owner --no-privileges --single-transaction --exit-on-error --dbname="$url" "$f"
echo "restored $ARCHIVE_NAME; schema revision: $(psql "$url" -tAc "select version_num from alembic_version")"'

# Create or replace a manual job that runs <script> in the Postgres tools
# image with the share mounted and ARCHIVE_NAME set. One PUT through ARM:
# az cannot attach volumes to a job.
put_archive_job() { # <job> <script> <archive name>
  local job=$1 script=$2 name=$3 env_id acr_user acr_pass body
  env_id=$(az containerapp env show -g "$RESOURCE_GROUP" -n "$CONTAINERAPPS_ENV_NAME" --query id -o tsv)
  acr_user=$(az acr credential show -n "$ACR_NAME" -g "$ACR_RESOURCE_GROUP" --query username -o tsv)
  acr_pass=$(az acr credential show -n "$ACR_NAME" -g "$ACR_RESOURCE_GROUP" --query 'passwords[0].value' -o tsv)
  body=$(mktemp)
  # Secrets travel through the environment, never through argv.
  JOB_SCRIPT=$script ARCHIVE_NAME=$name ACR_PASS=$acr_pass python3 -c '
import json, os, sys
location, env_id, server, user, identity, kv_uri, image, storage = sys.argv[1:9]
json.dump({
  "location": location,
  "identity": {"type": "UserAssigned", "userAssignedIdentities": {identity: {}}},
  "properties": {
    "environmentId": env_id,
    "workloadProfileName": "Consumption",
    "configuration": {
      "triggerType": "Manual",
      "replicaTimeout": 3600,
      "replicaRetryLimit": 0,
      "manualTriggerConfig": {"parallelism": 1, "replicaCompletionCount": 1},
      "registries": [{"server": server, "username": user, "passwordSecretRef": "acr-password"}],
      "secrets": [
        {"name": "acr-password", "value": os.environ["ACR_PASS"]},
        {"name": "database-url", "keyVaultUrl": kv_uri + "/secrets/database-url", "identity": identity},
      ],
    },
    "template": {
      "containers": [{
        "name": "pgtools",
        "image": image,
        "command": ["sh", "-c"],
        "args": [os.environ["JOB_SCRIPT"]],
        "env": [
          {"name": "PR_DATABASE_URL", "secretRef": "database-url"},
          {"name": "ARCHIVE_NAME", "value": os.environ["ARCHIVE_NAME"]},
        ],
        "resources": {"cpu": 0.5, "memory": "1Gi"},
        "volumeMounts": [{"volumeName": "archive", "mountPath": "/archive"}],
      }],
      "volumes": [{"name": "archive", "storageType": "AzureFile", "storageName": storage}],
    },
  },
}, sys.stdout)' "$LOCATION" "$env_id" "$ACR_SERVER" "$acr_user" "$(identity_id)" "$KV_URI" \
    "$(image_ref "$PG_TOOLS_REPO" "$PG_TOOLS_TAG")" "$ARCHIVE_ENV_STORAGE" >"$body"
  local sub
  sub=$(az account show --query id -o tsv)
  az rest --method put \
    --url "https://management.azure.com/subscriptions/$sub/resourceGroups/$RESOURCE_GROUP/providers/Microsoft.App/jobs/$job?api-version=$ARM_API" \
    --body "@$body" -o none
  rm -f "$body"
}

archive_size() { # <archive name>; prints bytes, or nothing if absent
  az storage file show --account-name "$ARCHIVE_STORAGE_ACCOUNT" --account-key "$(archive_key)" \
    --share-name "$ARCHIVE_SHARE" --path "$1" --query properties.contentLength -o tsv 2>/dev/null
}

list_archives() {
  az storage file list --account-name "$ARCHIVE_STORAGE_ACCOUNT" --account-key "$(archive_key)" \
    --share-name "$ARCHIVE_SHARE" --query "[?ends_with(name, '.dump')].[name, properties.contentLength]" -o tsv
}

pg_state() {
  az postgres flexible-server show -g "$RESOURCE_GROUP" -n "$POSTGRES_SERVER_NAME" --query state -o tsv
}

ensure_pg_running() {
  local state
  state=$(pg_state)
  case $state in
    Ready) ;;
    Stopped)
      log "Starting Postgres $POSTGRES_SERVER_NAME (it was stopped)"
      az postgres flexible-server start -g "$RESOURCE_GROUP" -n "$POSTGRES_SERVER_NAME" -o none ;;
    *) die "Postgres $POSTGRES_SERVER_NAME is '$state'; wait until it is Ready or Stopped" ;;
  esac
}
