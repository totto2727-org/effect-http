# @totto2727/effect-http

HTTP content negotiation, cache policies, conditional requests, security, request ID, signed cookies, server timing, IP restriction, and canonical trailing-slash middleware for Effect 4, published as eleven ESM subpath modules (`accepts`, `cacheControl`, `conditionalRequest`, `csrf`, `ipRestriction`, `requestId`, `responseCache`, `secureHeaders`, `serverTiming`, `signedCookies`, `trailingSlash`) with no root barrel export.

## Commands

Run from the repository root with Node.js 24, pnpm (`packageManager`), and `vp` on `PATH` (`nix develop` adds `nixfmt` and runs `vp config`):

- `vp install --frozen-lockfile`: Install locked dependencies.
- `vp run fix`: Apply Vite+ formatting and supported lint fixes (`vp check --fix`).
- `vp test run src/<module>.test.ts`: Run focused module tests.
- `vp run --no-cache ci`: Run formatting, lint (`@totto2727/oxlint/preset/library`), strict typecheck, tests, and `vp pack` build.
- `fslc fmt --check`, `fslc check --strict-tags`, `fslc lint`, `fslc verify --no-cache --strict-tags --engine explicit --depth 8`: Verify each FSL model under `docs/formal/model/*.fsl` (see [docs/formal/README.md](./docs/formal/README.md)).
- `vp pm pack --pack-destination tmp`: Create a consumer tarball under ignored `tmp/` (remove temporary TypeScript consumers before whole-project checks).

## Architecture and boundaries

- Keep reusable parsers and policy decisions pure and synchronous (`Result`/`Option`) independent of HTTP middleware; preserve error/environment types without calling `Effect.provide` inside middleware.
- Use Effect primitives (`Result`, `Option`, `Data.TaggedError`, `Ref`, `Record`, `Schema.URLFromString`, `HttpServerRequest.toURL`) rather than custom URL parsers, handwritten result unions, or mutable accumulators.
- Fail closed on malformed external input; never buffer arbitrary streams or cache authenticated/cookie-bearing requests by default. Keep parser limits and response budgets aligned with [docs/non-functional-requirements.md](./docs/non-functional-requirements.md).
- Formal public contracts and FSL models live in [docs/formal/README.md](./docs/formal/README.md) (`docs/formal/model/*.fsl`). Keep them aligned with implementation changes.
- Do not recreate Hono context/routers/JSX or capabilities already covered by Effect or `effront`. Prefer stricter documented security semantics over byte-for-byte Hono parity.

## Upstream and packaging rules

- Keep `origin` on `totto2727-org/effect-http` and `upstream` on `honojs/hono`. Update `docs/hono-compatibility.md`, `docs/upstream-differences.md`, and the [Hono migration guide](.agents/skills/effect-http/references/hono-to-effect/README.md) (and preserve `NOTICE`) whenever Hono comparisons or dispositions change.
- Keep Effect as a peer + dev dependency with zero unnecessary runtime dependencies; publish only the eleven module subpaths (no `src/index.ts`).
- Keep `pnpm-workspace.yaml` `minimumReleaseAge: 1440` (`minimumReleaseAgeStrict: true`), Vite+ catalog/overrides, and `.gitignore`-derived ignore patterns via `@totto2727/gitignore-patterns`.
- Keep `AGENTS.md` canonical (no `CLAUDE.md`, CLI, or `package.nix`). Publication runs on pushes to `main` via `.github/workflows/publish.yml`; do not modify workflows or trigger publication without explicit approval.
