#!/usr/bin/env bash
# Archive an environment's database to its archive share (non-destructive).
#
#   ./scripts/azure/archive.sh prod            # dump now
#   ./scripts/azure/archive.sh prod --list     # list existing archives
#
# The dump runs as a job inside the environment (see archive-lib.sh) and is
# verified by reading it back before it gets its final name. teardown.sh calls
# this first; run it on its own any time, e.g. at the end of a review cycle.
set -euo pipefail
source "$(dirname "$0")/lib.sh"
[[ $# -ge 1 ]] || { echo "usage: $0 <env> [--list]" >&2; exit 2; }
load_env "$1"
source "$(dirname "$0")/archive-lib.sh"
require_archive_settings

if [[ ${2:-} == --list ]]; then
  ensure_archive_account
  list_archives
  exit 0
fi

ensure_pg_running
log "Preparing the archive share and the dump job"
ensure_archive_runtime
NAME="$POSTGRES_DB-$ENV_NAME-$(date -u +%Y%m%dT%H%M%SZ).dump"
put_archive_job "$DUMP_JOB_NAME" "$DUMP_SCRIPT" "$NAME"

log "Dumping $POSTGRES_DB to $ARCHIVE_STORAGE_ACCOUNT/$ARCHIVE_SHARE/$NAME"
run_job "$DUMP_JOB_NAME" || die "dump failed; nothing was archived"
SIZE=$(archive_size "$NAME")
[[ ${SIZE:-0} -gt 0 ]] || die "the job reported success but $NAME is not on the share"
log "Archived $NAME ($SIZE bytes)"
echo "ARCHIVE_NAME=$NAME"
