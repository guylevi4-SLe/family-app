#!/usr/bin/env bash
# Builds the app against the local emulators, serves it, and runs a two-phone test
# (the shopping, chat and notes one by default, or the file named, e.g. tests/e2e-trips.mjs).
set -euo pipefail
# A server left over on the port would serve an old build: stop rather than test it.
if curl -sf http://localhost:4173 >/dev/null; then echo "Port 4173 is already in use (an old preview?)" >&2; exit 1; fi
VITE_USE_EMULATORS=1 npx vite build --outDir dist-e2e >/dev/null
# Started with node itself (not npx), so stopping it below stops the server, and frees the port for the next test.
node node_modules/vite/bin/vite.js preview --outDir dist-e2e --port 4173 --strictPort >/dev/null 2>&1 &
PREVIEW=$!
trap 'kill $PREVIEW 2>/dev/null || true' EXIT
for _ in $(seq 1 30); do curl -sf http://localhost:4173 >/dev/null && break; sleep 0.5; done
node "${1:-tests/e2e-offline-sync.mjs}"
