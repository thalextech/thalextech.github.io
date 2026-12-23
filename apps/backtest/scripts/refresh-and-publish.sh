#!/bin/sh
# Refresh both assets and regenerate derived history. Pass --push to publish.
set -eu
ROOT=$(CDPATH= cd -- "$(dirname -- "$0")/../../.." && pwd)
cd "$ROOT"
if [ "${1:-}" != "" ] && [ "${1:-}" != "--push" ]; then
  echo "Usage: $0 [--push]" >&2
  exit 2
fi
if [ "${1:-}" = "--push" ] && [ -n "$(git status --porcelain)" ]; then
  echo "Publishing requires a clean working tree. Commit or save existing changes first." >&2
  exit 1
fi
if [ "${1:-}" = "--push" ] && [ "$(git branch --show-current)" != main ]; then
  echo "Publishing requires the main branch." >&2
  exit 1
fi
PYTHON=${PYTHON:-python3}
"$PYTHON" -c 'import pandas, pyarrow, requests' || {
  echo "Install Python dependencies: pandas, pyarrow, requests (or set PYTHON)." >&2
  exit 1
}
[ -d apps/backtest/node_modules/hyparquet ] || (cd apps/backtest && npm ci)
[ -d apps/term-structure/node_modules/hyparquet ] || (cd apps/term-structure && npm ci)
"$PYTHON" apps/backtest/scripts/refresh-market-data.py
(cd apps/backtest && npm run build:data)
(cd apps/term-structure && node scripts/build-iv-rv.mjs)
if [ "${1:-}" = "--push" ]; then
  git add apps/backtest/source-data/thalex/*.parquet
  if git diff --cached --quiet; then
    echo "No data changes to publish."
    exit 0
  fi
  git commit -m 'Refresh BTC and ETH market history'
  git push origin main
  echo "Pushed. GitHub Actions will build all apps and deploy GitHub Pages."
fi
