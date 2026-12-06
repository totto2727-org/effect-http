#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../.."
root=$PWD
spec=docs/formal/model
fslc=${FSLC:-fslc}
[[ $("$fslc" --version) == 'fslc 5.3.0' ]]
[[ $(node -p 'process.versions.node.split(".")[0]') == 24 ]]
vp run --no-cache ci
mkdir -p tmp
consumer=$(mktemp -d "$root/tmp/public-contract.XXXXXX")
echo "Consumer and receipts: $consumer"
for model in policies route cacheOverlap negotiationFold cacheRules representation; do
  file="$spec/$model.fsl"
  "$fslc" fmt --check "$file"
  "$fslc" check --strict-tags "$file" | jq -e --arg model "$model" '.result == "ok" and ([.warnings[].kind] == (if $model == "policies" or $model == "cacheRules" then ["no_user_invariants"] else [] end))'
  "$fslc" lint "$file" | jq -e '.finding_count == 0'
  "$fslc" verify --no-cache --strict-tags --engine explicit --depth 8 "$file" > "$consumer/$model.proof.json"
  jq -e '.result == "proved" and .closure' "$consumer/$model.proof.json"
done
FSLC="$fslc" bash docs/formal/verify-peer.sh "$consumer"
"$fslc" conformance --depth 10 "$spec/cacheOverlap.fsl" > "$consumer/overlap.json"
python3 -B docs/formal/port/negotiation_cases.py "$consumer/fold.json" > "$consumer/negotiation.json"
python3 -B docs/formal/port/cache_cases.py "$consumer/cacheRules.json" > "$consumer/cache.json"
python3 -B docs/formal/port/policy_cases.py "$consumer/policies.json" "$consumer/representation.json" > "$consumer/raw-policies.json"
vp pm pack --pack-destination "$consumer"
archive=$(basename "$consumer"/*.tgz)
jq -n --arg archive "file:./$archive" '{name:"effect-http-porting-consumer",private:true,type:"module",packageManager:"pnpm@12.23.0",dependencies:{"@totto2727/effect-http":$archive,effect:"4.1.5"}}' > "$consumer/package.json"
cp docs/formal/{packed,replay-boundaries,replay-cache,replay-failures,replay-negotiation,replay-overlap,replay-policies,replay-route}.mjs "$consumer/"
cd "$consumer"
pnpm install --ignore-workspace --ignore-scripts
python3 "$root/docs/formal/surface.py" node_modules/@totto2727/effect-http
cp "$root/docs/formal/binding.mts.in" binding.mts
trap 'if [[ -f binding.mts ]]; then mv binding.mts binding.mts.receipt; fi' EXIT
"$root/node_modules/.bin/tsc" --ignoreConfig --noEmit --strict --module NodeNext --moduleResolution NodeNext --target ESNext --skipLibCheck binding.mts
node replay-policies.mjs
node replay-route.mjs
node replay-overlap.mjs
node replay-negotiation.mjs
node replay-cache.mjs
node replay-boundaries.mjs
node replay-failures.mjs
