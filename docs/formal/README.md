# Effect HTTP formal specification

Start with the [porting contract](public-contract.md) for the six published modules. It defines their data, wire grammars, decision order, failure channels, middleware execution, and shared cache lifecycle. The [coverage ledger](surface.md) maps the public package declarations to those rules and lists host obligations for an independent reimplementation.

## FSL models

The finite-state models in `model/` specify the decision tables, state transitions, and invariants that govern the six modules:

| Model                                        | Scope and bounds                                                                                                                        |
| -------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| [PolicyDecisions](model/policies.fsl)        | Point-wise decision tables for negotiation, cache control, preconditions, CSRF origin proofs, HSTS, and CSP.                            |
| [PublicRoute](model/route.fsl)               | Serial GET/POST composition of negotiation, public cache, validators, CSRF, and security headers (`hitMatches`, `emptyResponses`).      |
| [CacheOverlap](model/cacheOverlap.fsl)       | Concurrent in-flight cache misses and generation-based invalidation (`clearRetiresAll`, `staleDoesNotPublish`).                         |
| [NegotiationFold](model/negotiationFold.fsl) | Accept header grammar scanning, specificity/quality folding, and server-order tie-breaking.                                             |
| [CacheRules](model/cacheRules.fsl)           | Cache-Control directive syntax/duplicates, lookup eligibility, response admission, lifetime/age selection, and cache publication rules. |
| [Representation](model/representation.fsl)   | Final response status, method, existing validator, body eligibility, and 304/412 representation rendering (`hashIsRetrieval`).          |

Use the FSL models together with [public-contract.md](public-contract.md): the models define finite control and comparisons, while the porting contract defines concrete wire grammars, numeric bounds, storage limits, and host ports (URL parsing, UTC dates, SHA-256 digest, and clock/body handling).

## Verify the models

With `fslc` 5.3.0 on `PATH` (or `FSLC=/path/to/fslc`), verify each model from the repository root:

```sh
for file in docs/formal/model/*.fsl; do
  "${FSLC:-fslc}" fmt --check "$file"
  "${FSLC:-fslc}" check --strict-tags "$file"
  "${FSLC:-fslc}" lint "$file"
  "${FSLC:-fslc}" verify --no-cache --strict-tags --engine explicit --depth 8 "$file"
done
```

Explicit-state exploration reaches closure for all six models with zero lint findings. `policies.fsl` and `cacheRules.fsl` are point-wise decision tables and emit only `no_user_invariants` during `fslc check`.
