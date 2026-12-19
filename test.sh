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

echo "== pwa"
# The build must ship the manifest and a service worker that precaches the bundle.
test -f dist/manifest.webmanifest
grep -q '"./assets/index-' dist/sw.js
grep -q 'rel="manifest"' dist/index.html

echo "== twa"
# The TWA's origin proves it owns the app with this file (Vite copies public/ as-is).
grep -q '"delegate_permission/common.handle_all_urls"' dist/.well-known/assetlinks.json

echo "== privacy"
# The Play listing's privacy policy URL: served from the same origin.
grep -q "Privacy policy" dist/privacy.html

echo "OK"
