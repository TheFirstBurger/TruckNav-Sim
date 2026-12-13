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

# Overlay window manager (real electron/src/overlay.ts) against a mocked Electron API
EM="$TMP/em"; mkdir -p "$EM/node_modules/electron"
for f in overlay overlayState settingsManager settingsConstants; do
  sed -E 's#from "\./([A-Za-z]+)"#from "./\1.ts"#g' "$ROOT/electron/src/$f.ts" > "$EM/$f.ts"
done
echo '{"type":"module"}' > "$EM/package.json"
echo '{"name":"electron","type":"module","main":"index.js"}' > "$EM/node_modules/electron/package.json"
cp "$ROOT/tests/overlay-manager/electron-stub.js" "$EM/node_modules/electron/index.js"
cp "$ROOT/tests/overlay-manager/run.mjs" "$EM/run.mjs"
(cd "$EM" && node --no-warnings run.mjs | sed 's/ undefined$//')

# Map download/uninstall input validation + request gate (electron/src/mapSecurity.ts)
sed -E 's#from "\./([A-Za-z]+)"#from "./\1.ts"#g' "$ROOT/electron/src/mapSecurity.ts" > "$TMP/mapSecurity.ts"
cp "$ROOT/tests/map-security.test.mjs" "$TMP/map-security.test.mjs"
ROOT="$ROOT" node --no-warnings "$TMP/map-security.test.mjs" | tail -22
