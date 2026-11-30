#!/usr/bin/env bash
# Shared plumbing for the .githooks hooks (pre-commit, pre-push).
#
# Grading rule for a hook on a SHARED repo: a missing tool warns and skips
# (a hook that hard-bricks on a teammate's machine gets dropped with
# --no-verify and then nobody trusts the gate); a tool that RUNS and finds
# the code bad hard-fails.

note() { printf '\n▸ %s\n' "$*"; }
warn() { printf '⚠ %s\n' "$*"; }

PY_ROOT="$(git rev-parse --show-toplevel 2>/dev/null)"

# Python discovery: this checkout's external venv (it lives one level
# above the repo root), an in-repo venv, then whatever python3 exists.
# Returns nothing when no python is usable — callers branch on that.
find_python() {
  local candidate
  for candidate in \
    "$PY_ROOT/../.venv/bin/python" \
    "$PY_ROOT/.venv/bin/python" \
    "$(command -v python3 || true)"; do
    if [ -n "$candidate" ] && [ -x "$candidate" ]; then
      printf '%s' "$candidate"
      return 0
    fi
  done
  return 1
}
