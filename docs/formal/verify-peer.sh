#!/usr/bin/env bash
# Needs only this formal/ directory, fslc, Python's standard library and Node's built-in URL implementation.
set -euo pipefail
formal=$(cd "$(dirname "$0")" && pwd)
if [[ $# -gt 0 ]]; then
  output=$1
else
  mkdir -p tmp
  output=$(mktemp -d "$PWD/tmp/foreign-contract.XXXXXX")
fi
fslc=${FSLC:-fslc}
[[ $("$fslc" --version) == 'fslc 5.3.0' ]]
"$fslc" conformance --depth 0 "$formal/model/policies.fsl" > "$output/policies.json"
"$fslc" conformance --depth 4 "$formal/model/route.fsl" > "$output/route.json"
"$fslc" conformance --depth 4 "$formal/model/negotiationFold.fsl" > "$output/fold.json"
"$fslc" conformance --depth 0 "$formal/model/cacheRules.fsl" > "$output/cacheRules.json"
"$fslc" conformance --depth 0 "$formal/model/representation.fsl" > "$output/representation.json"
python3 -B "$formal/port/replay_peer.py" "$output"
printf 'Foreign replay vectors: %s\n' "$output"
