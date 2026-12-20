# Core HTTP migration recipes

Code-first Hono → Effect 4 comparisons for core routing, requests, errors, clients, streaming, WebSockets, and testing.

## Requests and validation

```ts
// Hono
app.post('/users/:id', async (c) => {
  const id = c.req.param('id')
  const body = await c.req.json()
  return c.json({ id, body })
})

// Effect 4
const Body = Schema.Struct({ name: Schema.String })
const createUser = HttpRouter.route(
  'POST',
  '/users/:id',
  Effect.gen(function* () {
    const params = yield* HttpRouter.params
    const body = yield* HttpServerRequest.schemaBodyJson(Body)
    return HttpServerResponse.jsonUnsafe({ id: params.id, body })
  }),
)
```

## Router and route metadata

```ts
// Hono
const api = new Hono().basePath('/api')
api.get('/health', (c) => c.text('ok'))

// Effect 4
const Routes = HttpRouter.addAll([
  HttpRouter.route('GET', '/health', Effect.succeed(HttpServerResponse.text('ok'))),
]).pipe(HttpRouter.prefixAll('/api'))
```

## Typed HTTP errors

```ts
// Hono
throw new HTTPException(404, { message: 'Not found' })

// Effect 4
class NotFound extends Data.TaggedError('NotFound')<{ readonly id: string }> {}
const route = handler.pipe(Effect.catchTag('NotFound', () => Effect.succeed(HttpServerResponse.empty({ status: 404 }))))
```

## Clients

```ts
// Hono (hc)
const client = hc<AppType>('https://api.example')
const res = await client.items.$get()

// Effect 4 (HttpClient or HttpApiClient)
const fetchItems = Effect.gen(function* () {
  const client = yield* HttpClient.HttpClient
  const res = yield* client.get('https://api.example/items')
  return yield* res.json
})
```

## Streaming and SSE

```ts
// Hono
app.get('/events', (c) =>
  streamSSE(c, async (stream) => {
    await stream.writeSSE({ data: 'ping' })
  }),
)

// Effect 4
const events = HttpRouter.route(
  'GET',
  '/events',
  Effect.succeed(
    HttpServerResponse.stream(Stream.make(new TextEncoder().encode('data: ping\n\n')), {
      contentType: 'text/event-stream',
    }),
  ),
)
```

## WebSockets

```ts
// Hono: upgradeWebSocket((c) => ({ onMessage(evt, ws) { ws.send(evt.data) } }))
// Effect 4
const wsRoute = HttpRouter.route(
  'GET',
  '/ws',
  Effect.gen(function* () {
    const req = yield* HttpServerRequest.HttpServerRequest
    const socket = yield* req.upgrade
    return yield* socket.run((chunk) => socket.writer(chunk))
  }),
)
```

## Testing

```ts
// Hono
const res = await app.request('/health')

// Effect 4 (@effect/vitest)
const handler = HttpEffect.toWebHandler(app)
const res = await handler(new Request('https://example.com/health'))
```

## Connection information

Built into Effect: read `request.remoteAddress` (trusted-proxy normalized) or `request.peerAddress` (direct transport peer) from `HttpServerRequest.HttpServerRequest`.

## Sources and verification boundaries

Targets Effect 4.1.5 (`effect/http`, `effect/http-api`, `effect/encoding`, `effect/socket`) and Hono baseline `f6fbaf0299c48eea9e656e03e2ffe7ac755e8823`.
