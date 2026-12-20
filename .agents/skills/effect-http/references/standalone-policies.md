# Standalone HTTP policy recipes

Concise usage for all 11 subpath exports of `@totto2727/effect-http` 0.2.0 (no root barrel export; peer `effect ^4.1.4`).

## Accept parsing and negotiation

```ts
import * as Accepts from '@totto2727/effect-http/accepts'
import { Effect, Option, Result } from 'effect'
import { HttpServerResponse } from 'effect/http'

const acceptJson = <E, R>(handler: Effect.Effect<HttpServerResponse.HttpServerResponse, E, R>) =>
  Effect.gen(function* () {
    const choice = yield* Effect.result(Accepts.negotiateEffect('mediaType', ['application/json']))
    if (Result.isFailure(choice)) return HttpServerResponse.empty({ status: 400 })
    if (Option.isNone(choice.success)) return HttpServerResponse.empty({ status: 406 })
    return yield* handler
  }).pipe(Effect.map(HttpServerResponse.setHeader('vary', 'Accept')))
```

## Cache policy and response storage

```ts
import * as CacheControl from '@totto2727/effect-http/cacheControl'
import * as ResponseCache from '@totto2727/effect-http/responseCache'

const cache =
  yield *
  ResponseCache.make({
    capacity: 128,
    ttlMilliseconds: 60_000,
    maxBodyBytes: 64 * 1024,
    vary: ['accept-language'],
    publicRoute: true,
  })
const cachedRoute = handler.pipe(CacheControl.middleware({ public: true, maxAge: 60 }), cache.middleware)
```

## Validators and preconditions

```ts
import * as ConditionalRequest from '@totto2727/effect-http/conditionalRequest'
import { HttpMiddleware } from 'effect/http'

const validated = handler.pipe(
  ConditionalRequest.middleware({ maxBodyBytes: 64 * 1024 }),
  HttpMiddleware.compression({ algorithms: ['gzip'], minSize: 1024 }),
)
```

For write preconditions, call `ConditionalRequest.evaluate(requestHeaders, validators, method)` before mutating state and return `412` on failure.

## CSRF and security headers

```ts
import * as Csrf from '@totto2727/effect-http/csrf'
import * as SecureHeaders from '@totto2727/effect-http/secureHeaders'

const protectedRoute = handler.pipe(
  Csrf.middleware({ allowedOrigins: ['https://app.example'] }),
  SecureHeaders.middleware(),
)
```

## IP restriction, request ID, signed cookies, server timing, and trailing slashes

```ts
import * as IpRestriction from '@totto2727/effect-http/ipRestriction'
import * as RequestId from '@totto2727/effect-http/requestId'
import * as ServerTiming from '@totto2727/effect-http/serverTiming'
import * as SignedCookies from '@totto2727/effect-http/signedCookies'
import * as TrailingSlash from '@totto2727/effect-http/trailingSlash'

const route = Effect.gen(function* () {
  const id = yield* RequestId.RequestId
  const user = yield* SignedCookies.read('sid', [currentKey, previousKey])
  const body = yield* ServerTiming.measure('db', loadData)
  const response = HttpServerResponse.text(`${id}:${Option.getOrElse(user, () => 'anon')}:${body}`)
  return yield* SignedCookies.set(
    response,
    { name: 'sid', value: 'alice', options: { httpOnly: true, secure: true, path: '/' } },
    currentKey,
  )
}).pipe(
  ServerTiming.middleware(),
  RequestId.middleware(),
  IpRestriction.middleware({ allowList: ['192.0.2.0/24'] }),
  TrailingSlash.middleware({ mode: 'trim' }),
)
```

## Order and service ownership

In `handler.pipe(inner, outer)`, `outer` runs first. Place `SecureHeaders` outside `Csrf` so `403` denials receive security headers, and `HttpMiddleware.compression` outside `ConditionalRequest.middleware` so deferred compression runs before ETag hashing. Provide `Digest`, `Mac`, `SecureRandom`, and `HttpPlatform` once at startup.

## Sources

See [package.json](https://github.com/totto2727-org/effect-http/blob/main/package.json) and [docs/hono-compatibility.md](https://github.com/totto2727-org/effect-http/blob/main/docs/hono-compatibility.md).
