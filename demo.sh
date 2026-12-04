#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$ROOT"

export FORMFERRY_BACKEND=mock
export FORMFERRY_DATA_DIR="$ROOT/.formferry-demo"

rm -rf "$FORMFERRY_DATA_DIR"

echo "============================================================"
echo " FormFerry end-to-end demo (MOCK MODE)"
echo " Fictional person: Alex Demo"
echo "============================================================"
echo

node src/cli.js enroll --profile fixtures/profiles/alex-demo.json
echo
node src/cli.js request --request fixtures/requests/hackathon-registration.json
echo
node src/cli.js request --request fixtures/requests/shipping.json
echo
node src/cli.js audit
echo
node src/cli.js stats --out "$ROOT/stats.json"
echo
echo "stats.json:"
node -e 'const s=require(process.argv[1]); console.log(JSON.stringify(s,null,2))' "$ROOT/stats.json"
