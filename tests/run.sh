#!/usr/bin/env bash
# Runs the pure-logic tests (routing cost model + overlay state). Needs Node 22.18+ (built-in TS type stripping).
# No dependencies: sources are copied to a temp dir with the Nuxt "~/" aliases rewritten to relative imports.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"' EXIT

mkdir -p "$TMP/routing"
sed -e 's#"~/assets/utils/routing/MinHeap"#"./MinHeap.ts"#' -e 's#"~/assets/utils/map/maths"#"./maths.ts"#' \
    "$ROOT/app/assets/utils/routing/algorithm.ts" > "$TMP/routing/algorithm.ts"
cp "$ROOT/app/assets/utils/routing/MinHeap.ts" "$ROOT/app/assets/utils/map/maths.ts" "$TMP/routing/"
node --no-warnings "$ROOT/tests/routing-scenario.mjs" "$TMP/routing"

cp "$ROOT/electron/src/overlayState.ts" "$TMP/overlayStateMain.ts"
sed 's#"../../../../electron/src/overlayState"#"./overlayStateMain.ts"#' "$ROOT/app/assets/utils/overlay/overlayState.ts" > "$TMP/builder.ts"
cp "$ROOT/tests/overlay-state.test.mjs" "$TMP/test.mjs"
node --no-warnings "$TMP/test.mjs"
