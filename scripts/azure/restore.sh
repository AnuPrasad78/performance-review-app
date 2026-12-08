#!/usr/bin/env bash
# Restore an archive into an environment's EMPTY database.
#
#   ./scripts/azure/restore.sh prod --list
#   ./scripts/azure/restore.sh prod <archive-name>.dump
#
# For bringing an environment back after teardown.sh: run setup.sh first
# (it creates an empty database), then this, then deploy.sh, whose migration
# job takes the restored schema forward to the code's head revision. The job
# refuses a database that already has tables and restores in one transaction.
set -euo pipefail
source "$(dirname "$0")/lib.sh"
[[ $# -eq 2 ]] || { echo "usage: $0 <env> --list | <archive-name>" >&2; exit 2; }
load_env "$1"
source "$(dirname "$0")/archive-lib.sh"
require_archive_settings
ensure_archive_account

if [[ $2 == --list ]]; then list_archives; exit 0; fi
NAME=$2
[[ $NAME == *.dump && $NAME != */* ]] || die "expected an archive file name ending in .dump (see --list)"
[[ -n $(archive_size "$NAME") ]] || die "no archive '$NAME' on $ARCHIVE_STORAGE_ACCOUNT/$ARCHIVE_SHARE (see --list)"

ensure_pg_running
log "Preparing the restore job"
ensure_archive_runtime
put_archive_job "$RESTORE_JOB_NAME" "$RESTORE_SCRIPT" "$NAME"

log "Restoring $NAME into $POSTGRES_DB"
run_job "$RESTORE_JOB_NAME" || die "restore failed; the database was left as it was"
log "Restored $NAME"
echo "Next: ./scripts/azure/deploy.sh $ENV_NAME   (migrates the restored schema to head)"
