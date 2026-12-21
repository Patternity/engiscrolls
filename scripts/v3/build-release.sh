#!/usr/bin/env bash
set -euo pipefail

legacy=${1:?Frozen legacy directory}
state=${2:?Durable refresh state directory}
: "${ENGISCROLLS_LEGACY_CATALOG_SHA256:?Pinned legacy catalog checksum required}"
test -f scripts/trust/v3-root.json || { echo 'The reviewed trust root scripts/trust/v3-root.json is not provisioned' >&2; exit 1; }
actual=$(sha256sum "$legacy/catalog.json" | cut -d ' ' -f 1)
test "$actual" = "$ENGISCROLLS_LEGACY_CATALOG_SHA256"

staging=$(mktemp -d)
trap 'rm -rf "$staging"' EXIT
# Per-repository failures and an incomplete starred list keep the last verified
# state and are reported as diagnostics; they do not stop the release.
npx tsx scripts/v3/cli.ts shadow-index pinned online "$state" > "$staging/index.json"
jq -e --arg initial "${ENGISCROLLS_V3_FIRST_CUTOVER:-yes}" --slurpfile legacy "$legacy/catalog.json" '
  (.cards | map(.id) | unique | length) == (.cards | length) and
  ($initial == "no" or (($legacy[0].scrolls | map(.entry.id)) - (.cards | map(.id)) | length == 0))
' "$staging/index.json" >/dev/null
mkdir -p public
cp -R "$legacy"/. public/
jq '.replaceLegacy = true' "$staging/index.json" > "$staging/publish-index.json"
npx tsx scripts/v3/split-index.ts "$staging/publish-index.json" public
timeout 120s npm run community || echo 'Community refresh failed; keeping the frozen community snapshot' >&2
VITE_CERTIFIED_CATALOG=required npm run build
