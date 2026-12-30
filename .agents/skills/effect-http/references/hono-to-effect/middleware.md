# Middleware migration recipes

Code-first Hono → Effect 4 + `@totto2727/effect-http` comparisons. Each section keeps the same anchors referenced by [import-paths.md](./import-paths.md).

## Composition and error boundaries

```ts
// Hono
app.use('/api/*', secureHeaders(), csrf())
app.get('/api/items', (c) => c.text('ok'))

// Effect 4
const route = HttpRouter.route('GET', '/api/items', Effect.succeed(HttpServerResponse.text('ok')))
const api = route.pipe(Csrf.middleware(), SecureHeaders.middleware()) // outer runs first
```

For shared groups, use `HttpRouter.middleware(policy).layer`. Provide runtime services (`Digest`, `Mac`, `SecureRandom`, `HttpPlatform`) once at `HttpRouter.serve(Routes)`.

## Authentication

Paths: `hono/basic-auth`, `hono/bearer-auth`, `hono/jwt`, `hono/jwk`.
Use [Alchemy's Better Auth integration](https://alchemy.run/better-auth/what-is-better-auth/) for application authentication instead of hand-rolled auth middleware.

## Body limit

Path: `hono/body-limit`.

```ts
// Hono
app.use('/upload', bodyLimit({ maxSize: 1024 }))

// Effect 4 (built-in)
const upload = handler.pipe(
  HttpMiddleware.decompression({ maxDecompressedSize: 1024 }),
  Effect.provideService(HttpIncomingMessage.MaxBodySize, ByteSize.bytes(1024)),
)
```

## Cache

Path: `hono/cache`.

```ts
// Hono
app.get('/items', cache({ cacheName: 'items' }), handler)

// Effect 4 + @totto2727/effect-http/responseCache
const itemsCache =
  yield *
  ResponseCache.make({
    capacity: 128,
    ttlMilliseconds: 60_000,
    maxBodyBytes: 64 * 1024,
    vary: ['accept-language'],
    publicRoute: true,
  })
const items = handler.pipe(CacheControl.middleware({ public: true, maxAge: 60 }), itemsCache.middleware)
```

## Combine

Path: `hono/combine`. Not needed in Effect — use `pipe`, `Effect.if`, or `Effect.catchTag`.

```ts
// Hono: app.use(some(authA, authB))
// Effect 4
const route = handler.pipe(Effect.if(isPublic, { onTrue: () => handler, onFalse: () => protectedHandler }))
```

## Compress

Path: `hono/compress`. Built into Effect.

```ts
// Hono
app.use('*', compress())

// Effect 4
const compressed = handler.pipe(HttpMiddleware.compression({ algorithms: ['gzip'], minSize: 1024 }))
```

## Context storage

Path: `hono/context-storage`. Not needed in Effect — `Context.Service` + `Effect.provideService` scopes values per fiber/request natively.

```ts
// Effect 4
const Tenant = Context.Service<string>('app/Tenant')
const scoped = handler.pipe(Effect.provideService(Tenant, 'acme'))
```

## CORS

Path: `hono/cors`. Built into Effect.

```ts
// Hono
app.use('/api/*', cors({ origin: 'https://app.example', credentials: true }))

// Effect 4
const api = handler.pipe(HttpMiddleware.cors({ allowedOrigins: ['https://app.example'], credentials: true }))
```

## CSRF

Path: `hono/csrf`.

```ts
// Hono
app.use('*', csrf({ origin: 'https://app.example' }))

// Effect 4 + @totto2727/effect-http/csrf
const protectedRoute = handler.pipe(Csrf.middleware({ allowedOrigins: ['https://app.example'] }))
```

## ETag

Path: `hono/etag`.

```ts
// Hono
app.use('*', etag())

// Effect 4 + @totto2727/effect-http/conditionalRequest
const validated = handler.pipe(
  ConditionalRequest.middleware({ maxBodyBytes: 64 * 1024 }),
  HttpMiddleware.compression({ algorithms: ['gzip'], minSize: 1024 }),
)
```

## IP restriction

Path: `hono/ip-restriction`.

```ts
// Hono
app.use('/admin/*', ipRestriction(getConnInfo, { allowList: ['192.0.2.0/24'], denyList: ['192.0.2.10'] }))

// Effect 4 + @totto2727/effect-http/ipRestriction
const admin = handler.pipe(
  IpRestriction.middleware({ allowList: ['192.0.2.0/24'], denyList: ['192.0.2.10'] }),
  HttpMiddleware.xForwardedHeaders({ trustedProxies: ['10.0.0.0/8'] }),
)
```

## Language

Path: `hono/language`.

```ts
// Hono
app.use('*', languageDetector({ supportedLanguages: ['en', 'ja'], fallbackLanguage: 'en' }))

// Effect 4 + @totto2727/effect-http/accepts
const handler = Effect.gen(function* () {
  const lang = Option.getOrElse(yield* Accepts.negotiateEffect('language', ['en', 'ja']), () => 'en')
  return HttpServerResponse.text(lang, { headers: { vary: 'Accept-Language' } })
})
```

## Logger

Path: `hono/logger`. Built into Effect.

```ts
// Hono: app.use('*', logger())
// Effect 4
const logged = handler.pipe(HttpMiddleware.logger)
```

## Mount

Path: `hono/mount`. Built into Effect.

```ts
// Hono: app.mount('/legacy', legacyFetch)
// Effect 4
const legacy = HttpRouter.route('*', '/legacy/*', HttpEffect.fromWebHandler(legacyFetch))
```

## Powered by

Path: `hono/powered-by`. Not needed — one header call (`SecureHeaders` strips `X-Powered-By` by default).

```ts
// Effect 4
const tagged = handler.pipe(Effect.map(HttpServerResponse.setHeader('x-powered-by', 'MyApp')))
```

## Pretty JSON

Path: `hono/pretty-json`. Not needed — format directly when building the JSON response.

```ts
// Effect 4
HttpServerResponse.text(JSON.stringify(payload, undefined, 2), { contentType: 'application/json' })
```

## Request ID

Path: `hono/request-id`.

```ts
// Hono
app.use('*', requestId())
app.get('/', (c) => c.text(c.get('requestId')))

// Effect 4 + @totto2727/effect-http/requestId
const route = Effect.gen(function* () {
  const id = yield* RequestId.RequestId
  return HttpServerResponse.text(id)
}).pipe(RequestId.middleware())
```

## Secure headers

Path: `hono/secure-headers`.

```ts
// Hono
app.use('*', secureHeaders())

// Effect 4 + @totto2727/effect-http/secureHeaders
const secured = handler.pipe(SecureHeaders.middleware())
```

## Timeout

Path: `hono/timeout`. Built into Effect.

```ts
// Hono
app.use('/slow', timeout(2000))

// Effect 4
const bounded = handler.pipe(
  Effect.timeoutOrElse({
    duration: '2 seconds',
    orElse: () => Effect.succeed(HttpServerResponse.text('Gateway Timeout', { status: 504 })),
  }),
)
```

## Timing

Path: `hono/timing`.

```ts
// Hono
app.use('*', timing())
app.get('/', async (c) => {
  startTime(c, 'db')
  const v = await query()
  endTime(c, 'db')
  return c.text(v)
})

// Effect 4 + @totto2727/effect-http/serverTiming
const route = Effect.gen(function* () {
  const value = yield* ServerTiming.measure('db', query)
  return HttpServerResponse.text(value)
}).pipe(ServerTiming.middleware())
```

## Trailing slash

Path: `hono/trailing-slash`.

```ts
// Hono
app.use('*', trimTrailingSlash())

// Effect 4 + @totto2727/effect-http/trailingSlash (redirect) or HttpRouter.RouterConfig ({ ignoreTrailingSlash: true })
const canonical = handler.pipe(TrailingSlash.middleware({ mode: 'trim' }))
```

## Cookie

Path: `hono/cookie`.

```ts
// Hono
const theme = getCookie(c, 'theme')
setCookie(c, 'theme', 'dark', { httpOnly: true, secure: true, sameSite: 'Lax', path: '/' })
const sid = await getSignedCookie(c, secret, 'sid')
await setSignedCookie(c, 'sid', 'alice', secret, { httpOnly: true, secure: true, path: '/' })

// Effect 4 + @totto2727/effect-http/signedCookies
const request = yield * HttpServerRequest.HttpServerRequest
const theme = request.cookies.theme
const res =
  yield *
  HttpServerResponse.setCookie(HttpServerResponse.text('ok'), 'theme', 'dark', {
    httpOnly: true,
    secure: true,
    sameSite: 'lax',
    path: '/',
  })
const sid = yield * SignedCookies.read('sid', [key])
const signedRes =
  yield *
  SignedCookies.set(res, { name: 'sid', value: 'alice', options: { httpOnly: true, secure: true, path: '/' } }, key)
```

## Conninfo

Path: `hono/conninfo`. Built into Effect (`request.remoteAddress` and `request.peerAddress`).

```ts
// Hono: const { remote } = getConnInfo(c)
// Effect 4
const request = yield * HttpServerRequest.HttpServerRequest
const clientIp = request.remoteAddress // Option<string>; use request.peerAddress for direct transport peer
```

## Proxy

Path: `hono/proxy`.

```ts
// Hono
app.all('/upstream/*', (c) => proxy(`https://api.example${c.req.path}`))

// Effect 4 (built-in HttpClient + converters)
const forward = Effect.gen(function* () {
  const req = yield* HttpServerRequest.HttpServerRequest
  const client = yield* HttpClient.HttpClient
  const outgoing = yield* HttpServerRequest.toClientRequest(req)
  const upstream = yield* client.execute(HttpClientRequest.prependUrl(outgoing, 'https://api.example'))
  return HttpServerResponse.fromClientResponse(upstream)
})
```

## Validation boundaries

All examples target Effect 4.1.5 and `@totto2727/effect-http` 0.2.0. Keep `HttpPlatform`, `Digest`, `Mac`, `SecureRandom`, and `HttpClient` as service requirements provided at the server entry point.
