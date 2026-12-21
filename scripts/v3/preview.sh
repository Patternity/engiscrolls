#!/usr/bin/env bash
set -euo pipefail

output=$(realpath -m "${1:?Provide a dedicated output directory}")
mkdir -p "$output"
if [ ! -f public/catalog.json ]; then
  printf '%s\n' '{"schemaVersion":1,"scrolls":[]}' > public/catalog.json
fi
VITE_CERTIFIED_CATALOG=1 npm run build
npx tsx tests/prepare-frontend-demo.ts "$output"
ENGISCROLLS_PILOT_CATALOG="$output/engiscrolls/certified-catalog.json" npx tsx --test tests/architecture-v3-pilot.test.ts

npx tsx -e "import { writeScrollPages } from './scripts/scroll-pages'; writeScrollPages(process.argv[1]).catch(error => { console.error(error); process.exitCode = 1; })" "$output/engiscrolls"
