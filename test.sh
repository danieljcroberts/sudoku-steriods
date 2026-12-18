#!/usr/bin/env bash
# Factory test suite: type check, format check, unit + DOM tests, production build.
set -euo pipefail
cd "$(dirname "$0")"

if [ ! -d node_modules ]; then
  npm ci --no-audit --no-fund
fi

echo "== typecheck"
npx --no-install tsc --noEmit

echo "== format"
npx --no-install prettier --check . --log-level warn

echo "== tests"
npx --no-install vitest run

echo "== build"
npx --no-install vite build --logLevel warn

echo "OK"
