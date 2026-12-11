import { expect, it } from '@effect/vitest'
import { Effect, Layer, Option, Ref, Schema } from 'effect'
import { Digest } from 'effect/crypto'
import { HttpRouter, HttpServerRequest, HttpServerResponse } from 'effect/http'

import * as Accepts from './accepts.ts'
import * as CacheControl from './cacheControl.ts'
import * as ConditionalRequest from './conditionalRequest.ts'
import * as Csrf from './csrf.ts'
import * as ResponseCache from './responseCache.ts'
import * as SecureHeaders from './secureHeaders.ts'

it.effect(
  'negotiation, public cache, validators and security policies compose through real Web requests',
  Effect.fnUntraced(function* () {
    const englishText = yield* Ref.make('en')
    const executions = yield* Ref.make(0)
    const cache = yield* ResponseCache.make({
      publicRoute: true,
      capacity: 8,
      ttlMilliseconds: 60_000,
      maxBodyBytes: 1024,
      vary: ['accept-language'],
    })
    const read = Effect.gen(function* () {
      const language = yield* Accepts.negotiateEffect('language', ['en', 'ja'])
      yield* Ref.update(executions, (count) => count + 1)
      const english = yield* Ref.get(englishText)
      return HttpServerResponse.text(
        Option.match(language, {
          onNone: () => 'unavailable',
          onSome: (value) => (value === 'en' ? english : value),
        }),
        { headers: { vary: 'Accept-Language' } },
      )
    }).pipe(
      CacheControl.middleware({ public: true, maxAge: 30 }),
      cache.middleware,
      ConditionalRequest.middleware({ maxBodyBytes: 1024 }),
      Csrf.middleware(),
      SecureHeaders.middleware(),
      Effect.catch(() => Effect.succeed(HttpServerResponse.empty({ status: 400 }))),
    )
    const write = Effect.gen(function* () {
      const { text } = yield* HttpServerRequest.schemaBodyJson(Schema.Struct({ text: Schema.String }))
      yield* Ref.set(englishText, text)
      yield* cache.invalidateAll
      return HttpServerResponse.empty({ status: 204 })
    }).pipe(Csrf.middleware(), SecureHeaders.middleware())
    const routes = HttpRouter.addAll([
      HttpRouter.route('GET', '/content', read),
      HttpRouter.route('POST', '/content', write),
    ]).pipe(Layer.provideMerge(Digest.layerWebCrypto))
    const { handler } = yield* Effect.acquireRelease(
      Effect.sync(() => HttpRouter.toWebHandler(routes, { disableLogger: true })),
      ({ dispose }) => Effect.promise(dispose),
    )
    const context = yield* Effect.context<never>()
    const request = (language: string, headers: Record<string, string> = {}) =>
      Effect.promise((signal) =>
        handler(
          new Request('https://example.com/content', { headers: { 'accept-language': language, ...headers }, signal }),
          context,
        ),
      )
    const update = (origin: string) =>
      Effect.promise((signal) =>
        handler(
          new Request('https://example.com/content', {
            method: 'POST',
            headers: { origin, 'content-type': 'application/json', 'sec-fetch-site': 'same-origin' },
            body: '{"text":"updated"}',
            signal,
          }),
          context,
        ),
      )
    const text = (response: Response) => Effect.promise(() => response.text())

    const english = yield* request('en')
    expect(yield* text(english)).toBe('en')
    const englishEtag = english.headers.get('etag')
    expect(englishEtag).toMatch(/^"[a-f0-9]{64}"$/)
    const hit = yield* request('en')
    expect(yield* text(hit)).toBe('en')
    expect(hit.headers.get('age')).toBe('0')
    expect(hit.headers.get('etag')).toBe(englishEtag)
    expect(yield* Ref.get(executions)).toBe(1)

    const japanese = yield* request('ja')
    expect(yield* text(japanese)).toBe('ja')
    expect(japanese.headers.get('etag')).not.toBe(englishEtag)
    const unchanged = yield* request('en', { 'if-none-match': englishEtag ?? '' })
    expect(unchanged.status).toBe(304)
    expect(yield* text(unchanged)).toBe('')
    expect(unchanged.headers.get('etag')).toBe(englishEtag)
    expect(unchanged.headers.get('cache-control')).toBe('public, max-age=30')
    expect(unchanged.headers.get('x-content-type-options')).toBe('nosniff')
    expect(unchanged.headers.get('vary')?.toLowerCase()).toContain('accept-language')
    expect(unchanged.headers.get('vary')?.toLowerCase()).toContain('sec-fetch-site')

    const denied = yield* update('https://other.example')
    expect(denied.status).toBe(403)
    expect(denied.headers.get('cache-control')).toBe('no-store')
    expect(denied.headers.get('x-frame-options')).toBe('DENY')
    expect(yield* Ref.get(englishText)).toBe('en')
    expect(yield* text(yield* request('en'))).toBe('en')
    expect(yield* Ref.get(executions)).toBe(3)

    const accepted = yield* update('https://example.com')
    expect(accepted.status).toBe(204)
    const fresh = yield* request('en')
    expect(yield* text(fresh)).toBe('updated')
    expect(fresh.headers.get('etag')).not.toBe(englishEtag)
    expect(yield* Ref.get(executions)).toBe(4)
  }),
)
