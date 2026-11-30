#!/usr/bin/env bash
# One-time setup per clone: point git at the in-repo hook directory.
#
# core.hooksPath is LOCAL config (it lives in .git/config, which is never
# pushed), so every machine that wants the gates runs this once:
#   bash scripts/setup-hooks.sh
set -euo pipefail

cd "$(dirname "$0")/.."
git config core.hooksPath .githooks
echo "hooks active — verify with: git config core.hooksPath"
