#!/usr/bin/env bash
set -euo pipefail

legacy=${1:?Frozen legacy directory}
root=${2:?Provisioned public trust root}
state=${3:?Durable refresh state directory}
: "${ENGISCROLLS_LEGACY_CATALOG_SHA256:?Pinned legacy catalog checksum required}"
actual=$(sha256sum "$legacy/catalog.json" | cut -d ' ' -f 1)
test "$actual" = "$ENGISCROLLS_LEGACY_CATALOG_SHA256"

staging=$(mktemp -d)
trap 'rm -rf "$staging"' EXIT
npx tsx scripts/v3/cli.ts shadow-index 2008-01-01T00:00:00Z "$(date -u +%FT%TZ)" "$root" online "$state" > "$staging/index.json"
jq -e --arg initial "${ENGISCROLLS_V3_FIRST_CUTOVER:-yes}" --slurpfile legacy "$legacy/catalog.json" '
  .searchComplete and
  (.cards | map(.id) | unique | length) == (.cards | length) and
  ($initial == "no" or (($legacy[0].scrolls | map(.entry.id)) - (.cards | map(.id)) | length == 0))
' "$staging/index.json" >/dev/null
mkdir -p public
cp -R "$legacy"/. public/
jq '.replaceLegacy = true' "$staging/index.json" > "$staging/publish-index.json"
npx tsx scripts/v3/split-index.ts "$staging/publish-index.json" public
VITE_CERTIFIED_CATALOG=required npm run build
