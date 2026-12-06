# Effect HTTP reimplementation contract

Start with the [porting contract](public-contract.md) for the six published modules. It defines their data, wire grammars, decision order, failure channels, middleware execution and shared cache lifecycle. The [coverage ledger](surface.md) maps the actual package declarations to those rules and names what still prevents a claim of independent rewrite conformance. The code witnesses and observations use `d95c29ba05f78c877728e5b13cd80a09f9c17e34` with Effect 4.1.5.

## Can this contract drive a rewrite?

There is an executable second-language binding for all six modules. The FSL kernels define finite control and comparisons. The [port contract](public-contract.md) and `port/` define concrete data, grammar, numeric arithmetic, storage and external port conventions. **Use the three together:** an abstract name such as `BadList` does not tell a new implementation how to parse a real ETag list. No production TypeScript or imported Effect object is used by the Python policy logic. The URL port uses the standard WHATWG runtime, and the digest port uses Python's standard library.

To run the independent implementation, copy just `docs/formal/` to an empty directory. No npm packages, project sources, TypeScript or Vite are needed. With `fslc` 5.3.0, Node for its built-in URL parser, and Python 3, run:

```sh
bash formal/verify-peer.sh
```

This compiles the tables and opens a temporary **loopback-only** Python WSGI server. A separate HTTP client traverses all 288 modeled route transitions using real requests. It restores the public prefix before each probe and checks status, body, headers and origin calls against FSL. Expect 1,944 requests and no server left running. The WSGI handler is a test peer, not a new supported server or router. This demonstrates a concrete rewrite of the reference composition; it is not a double-blind implementation exercise or an unbounded proof that every target runtime agrees.

## Run the checks

Use Node.js 24, pnpm 12.23.0, Vite+, jq, Python 3 and FSL 5.3.0. The checked compiler source revision is `b08e371622f114665a1d928170cdfe926cc39952` (`fsl-release-v5.3-b08e3716.zip`, SHA-256 `fdc193cb88c88085e3f6a6c435821cf2c6382aa6e73c344f6d764a0b623f0121`). Set `FSLC` to an absolute compiler path if it is not on PATH. From the repository root:

```sh
vp env exec --node 24.22.3 vp install --frozen-lockfile
vp env exec --node 24.22.3 bash docs/formal/verify.sh
```

The script runs a fresh project CI, checks and lints the FSL files, requires explicit closure, and generates language-neutral conformance vectors. It builds a tarball, installs that archive and the pinned Effect peer in a separate consumer, checks declarations against the ledger and compiles strict NodeNext examples including invalid calls. The replay programs reject a module that resolves outside that consumer's installed `node_modules`. Receipts and the standalone consumer stay in the printed `tmp/` directory. Nothing is published.

| Model                                        | State and bounds                                                                                                                                                                                       | Check and interpretation                                                                                                                                                                                                                                                                                                                                                                                                                     |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [PolicyDecisions](model/policies.fsl)        | One observation per independent public call. Wire inputs are equivalence classes, not arbitrary strings. Reachable observations: 29.                                                                   | [Decision replay](replay-policies.mjs) exercises all 3,742 initial input tuples. The six operations contribute 28 negotiation, 12 cache directive, 3,600 precondition, 75 CSRF, 12 HSTS and 15 CSP cases. Explicit closure checks result-domain bounds and four reachability witnesses; it has **no** independent safety invariant. Compare actual outputs to the FSL decisions to test semantics.                                           |
| [PublicRoute](model/route.fsl)               | Serial GET/POST requests, one URL, two accepted languages, capacity one, a one-second entry lifetime, stepwise clock, no origin delay, two fixed bodies.                                               | [Route replay](replay-route.mjs) covers 18 reachable states and all 288 outgoing transitions, including self-transitions, through actual `HttpRouter` routes. Two state invariants and one transition property constrain the abstract machine. Independent probes check both variants after each transition.                                                                                                                                 |
| [CacheOverlap](model/cacheOverlap.fsl)       | One key, capacity one, a fixed fresh clock, up to two misses stopped at the application handler, then independently released. Pending generations are compared by equality, not by a wrapping counter. | [Overlap replay](replay-overlap.mjs) exercises all 97 enabled transitions in 23 states through 268 Web requests. The 110 `requires_failed` combinations are invalid harness schedules, not denied HTTP requests. A no-store GET probes the visible entry after each action.                                                                                                                                                                  |
| [NegotiationFold](model/negotiationFold.fsl) | Three quote/escape modes, five symbol classes and ordinal rank/quality comparisons. 11 reachable states, 286 transitions.                                                                              | The [Python port](port/negotiation.py) executes the projected FSL transition table on each input code unit and each comparison. [Raw replay](replay-negotiation.mjs) compares full parsed values, first failures and chosen original offers on 2,026 inputs, including all 1,001 quality values and list/byte/parameter limits. 1,691 inputs also exercise Web Headers, Request and Effect request bindings without consuming bodies.        |
| [CacheRules](model/cacheRules.fsl)           | Point-wise classifications of directive syntax/duplicates, request/response admission, age source, TTL source and publication.                                                                         | The [Python port](port/cache.py) supplies every declared directive and performs actual LRU storage, byte copies and millisecond arithmetic. [Packed replay](replay-cache.mjs) checks 306 raw parses, 16 canonical formats, 13 configurations and 645 requests over 312 independent cache scenarios. No safety invariant is claimed for this decision table.                                                                                  |
| [Representation](model/representation.fsl)   | Final response status, method, existing validator, body eligibility and resulting response transformation.                                                                                             | [Validator](port/conditional.py) and [security](port/security.py) ports classify real wire/config inputs, use the FSL tables and construct actual outputs. [Packed boundary replay](replay-boundaries.mjs) compares 1,275 observations including digest calls and exact bytes hashed, cookies and header retention, required error causes, normalized URL decisions, denied handler counts, CSP serialization and immutable policy defaults. |

The state machines serve different purposes. A decision call does not need a history to exercise its input matrix. A route call does: for every outgoing transition restore one shortest public prefix in a fresh router/cache, perform the action, then issue a GET and observe origin calls, bytes and Age. Restart from the same prefix for the second language, since a miss on the first probe could evict it. Across the prefixes, actions and probes this makes 1,944 Web requests. The TypeScript adapter supplies real header strings, not a precomputed decision. Expected decisions come from FSL. Fixture-specific HTTP status, headers and SHA-256 reference values make the projection explicit. Port these adapters, not the TypeScript implementation, to compare a new binding.

## Use the negotiation contract from another language

`NegotiationFold` is a transducer, not a list of accepted example headers. Classify each raw code unit as `Quote`, `Backslash`, `Comma`, `Semicolon` or `Ordinary`. Execute its `scan` transitions, splitting only on the requested `MemberEnd` or `PartEnd` event. Finish in `Outside` or reject the whole list; perform the A1..A2 lexical and cardinality checks at the boundaries in the port contract. For A3 retain the numeric rank, quality and original offer in the host language and feed the comparison orders to `considerRange` and `considerOffer`. This makes the same machine usable with lists up to the product limits, without expanding every possible string into model states.

The standalone Python port reads NDJSON, uses no TypeScript code and can evaluate inputs not in the replay corpus. From the repository root substitute the printed consumer directory for `$consumer`:

```sh
printf '%s\n' '{"kind":"language","header":"en;q=0,*","offers":["en-US","JA"]}' \
  | python3 docs/formal/port/negotiation.py "$consumer/fold.json"
```

The negotiation result is `{"ok":"JA"}`. The output also contains the parsed preference list. This is evidence of implementing the negotiation boundary in a second language, not evidence that every possible input produces the same outputs. URL, crypto, cache, and middleware are separate system boundaries.

## Host interfaces

The Python code implements policy, not the browser URL standard or Effect runtime. `port/web-urls.mjs` reads only standard `URL` properties to implement the injected parse port; it imports no package code. A new runtime must supply equivalent normalized `protocol`, `username`, `password`, `pathname`, `search`, `hash` and `origin` properties, or a decoding failure. The server binding must expose the trusted request URL resolution described in O3. The Date binding supplies a timestamp and standard UTC formatted value for application date objects; `port/httpdate.py` checks raw wire dates independently. The validator port accepts a digest callback (Python uses `hashlib.sha256`) and never needs bytes for an unknown-length body. Reading a stream in order to classify it is a binding error.

## What a pass establishes

At this revision the explicit checks returned `proved` with `closure: true`, the packed replays agreed, and the baseline suite passed 264 tests. Closed state spaces are complete **only for the finite models**. The 3,600 precondition combinations use one current strong tag and one valid last-modified instant. They do not verify the full validator grammar. The route model has no overlapping requests, and advancing one second models logical expiration rather than physical deletion.

Independent negative controls used fresh copies extracted from the actual archive:

- Changing the offer update from `quality > best.quality` to `>=` made blank Accept-Charset select `utf-16` instead of no offer. The decision replay failed.
- Changing cache eligibility from `now < expiresAt` to `<=` served the resident English response at precisely 1,000 ms instead of invoking the origin. The post-transition probe failed. The outer store TTL exceeds one second, so its own expiry cannot mask this change.
- Removing the generation recheck immediately before insertion let a stale finisher evict a newer live entry at capacity one. Start Left, invalidate, start and finish Right, then finish Left. A fresh probe missed instead of receiving `RightBody`. Separate generation keys prevent reading the stale body but do not, alone, prevent this eviction.

A separate negative control changed only the Python peer to return English bytes after selecting Japanese. The first Japanese probe rejected the response. No TypeScript artifact participated in this counterexample.

`CacheOverlap` checks public/private/failed origin completions at application-controlled boundaries. It does not assume the individual Ref and Cache operations form a transaction. The harness cannot pause the runtime inside those operations, and a pass does not quantify over every possible internal scheduling point. Its actor-specific fixture bodies name two public origin snapshots, not request credentials.

These checks establish that a divergence can reach the real public interface. They do not prove the TypeScript program for arbitrary values or replace the open rows in the ledger. The earlier `5270d7f`/`569cff1` response-cache privacy work is complementary; it is not a prerequisite or evidence about unrelated modules. Reassess affected rows whenever any public declaration, policy implementation, or external port changes. Do not advance the synchronization reference based on an export count alone.
