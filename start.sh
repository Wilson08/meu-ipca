#!/usr/bin/env bash
# Start meu-ipca: sets up what's missing (Python env, dashboard build), then runs the
# local server. Safe to run every time; setup steps are skipped when already done.
#
#   ./start.sh              # http://localhost:8765
#   ./start.sh --port 9000  # extra arguments go to `meu-ipca serve`
set -euo pipefail

cd "$(dirname "$0")"  # the database and received pages live in ./data

say() { printf '\033[1m==> %s\033[0m\n' "$*"; }
die() { printf 'error: %s\n' "$*" >&2; exit 1; }

command -v python3 >/dev/null || die "python3 not found (3.10 or newer is required)"
python3 -c 'import sys; sys.exit(sys.version_info < (3, 10))' || die "Python 3.10 or newer is required"
command -v npm >/dev/null || die "npm not found (Node.js 20 or newer is required to build the dashboard)"

# 1. Python environment
if [ ! -x .venv/bin/python ]; then
  say "Creating Python environment (.venv)"
  if ! python3 -m venv .venv >/dev/null 2>&1; then
    # Debian/Ubuntu without the python3-venv package: use virtualenv instead (no sudo needed)
    rm -rf .venv
    python3 -m pip install --quiet --user virtualenv
    python3 -m virtualenv --quiet .venv
  fi
fi
if [ ! -f .venv/.installed ] || [ pyproject.toml -nt .venv/.installed ]; then
  say "Installing meu-ipca"
  .venv/bin/pip install --quiet -e ".[dev]"
  touch .venv/.installed
fi

# 2. Dashboard
if [ ! -d web/node_modules ]; then
  say "Installing dashboard dependencies"
  (cd web && npm ci --silent)
fi
if [ ! -f web/dist/index.html ] || [ -n "$(find web/src web/index.html -newer web/dist/index.html -print -quit)" ]; then
  say "Building dashboard"
  (cd web && npm run --silent build >/dev/null)
fi

# 3. Server
say "Starting meu-ipca"
exec .venv/bin/meu-ipca serve "$@"
