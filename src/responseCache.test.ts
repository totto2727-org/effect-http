import { describe, expect, it } from '@effect/vitest'
import { Deferred, Effect, Exit, Fiber, Result, Stream } from 'effect'
import * as HttpEffect from 'effect/http/HttpEffect'
import * as HttpServerRequest from 'effect/http/HttpServerRequest'
import * as HttpServerResponse from 'effect/http/HttpServerResponse'
import { TestClock } from 'effect/testing'

import * as ResponseCache from './responseCache.ts'

const options = {
  capacity: 2,
  ttlMilliseconds: 10_000,
  maxBodyBytes: 100,
  vary: ['accept-language'],
  publicRoute: true,
} as const
const webHandler = Effect.fnUntraced(function* (
  app: Effect.Effect<HttpServerResponse.HttpServerResponse, never, HttpServerRequest.HttpServerRequest>,
) {
  const context = yield* Effect.context<never>()
  const handler = HttpEffect.toWebHandler(app)
  return (request: Request) => Effect.promise(() => handler(request, context))
})

const fixture = Effect.fnUntraced(function* (overrides: Partial<ResponseCache.Options> = {}) {
  let count = 0
  const cache = yield* ResponseCache.make({ ...options, ...overrides })
  const handler = yield* webHandler(cache.middleware(Effect.sync(() => HttpServerResponse.text(String(++count)))))
  return { cache, handler, count: () => count }
})

const readText = (response: Response) => Effect.promise(() => response.text())

describe('ResponseCache', () => {
  it.effect.each([
    { capacity: 0 },
    { capacity: 1.5 },
    { maxBodyBytes: -1 },
    { maxBodyBytes: Infinity },
    { ttlMilliseconds: 0 },
    { ttlMilliseconds: NaN },
    { vary: ['authorization'] },
    { vary: ['bad,header'] },
    { vary: ['accept-language\n'] },
  ])(
    'reports invalid configuration through its generated error %j',
    Effect.fnUntraced(function* (overrides) {
      const exit = yield* Effect.exit(ResponseCache.make({ ...options, ...overrides }))
      const error = Result.getOrThrow(Exit.findDefect(exit))
      expect(error).toBeInstanceOf(ResponseCache.ConfigError)
    }),
  )
  it.effect(
    'normalizes and deduplicates declared variants before emitting Vary and keying responses',
    Effect.fnUntraced(function* () {
      const { handler } = yield* fixture({ vary: ['X-Theme', 'Accept-Language', 'accept-language'] })
      const request = (theme: string) =>
        new Request('https://example.com/', {
          headers: { 'accept-language': 'ja', 'x-theme': theme },
        })
      const first = yield* handler(request('dark'))
      expect(first.headers.get('vary')).toBe('accept-language, x-theme')
      expect(yield* readText(first)).toBe('1')
      expect(yield* readText(yield* handler(request('light')))).toBe('2')
      expect(yield* readText(yield* handler(request('dark')))).toBe('1')
    }),
  )
  it.effect(
    'reuses public GET responses and manually invalidates',
    Effect.fnUntraced(function* () {
      const { handler, cache } = yield* fixture()
      const request = () => new Request('https://example.com/')
      expect(yield* readText(yield* handler(request()))).toBe('1')
      const hit = yield* handler(request())
      expect(yield* readText(hit)).toBe('1')
      expect(hit.headers.get('age')).toBe('0')
      yield* cache.invalidateAll
      expect(yield* readText(yield* handler(request()))).toBe('2')
    }),
  )
  it.effect(
    'isolates declared variants, hosts and targets',
    Effect.fnUntraced(function* () {
      const { handler } = yield* fixture({ capacity: 10 })
      const fetch = (url: string, language: string) =>
        Effect.flatMap(handler(new Request(url, { headers: { 'accept-language': language } })), readText)
      expect(yield* fetch('https://one.test/a', 'en')).toBe('1')
      expect(yield* fetch('https://one.test/a', 'ja')).toBe('2')
      expect(yield* fetch('https://two.test/a', 'en')).toBe('3')
      expect(yield* fetch('https://one.test/b', 'en')).toBe('4')
      expect(yield* fetch('https://one.test/a', 'en')).toBe('1')
    }),
  )
  it.effect(
    'evicts the least recently used entry',
    Effect.fnUntraced(function* () {
      const { handler } = yield* fixture()
      const fetch = (path: string) => Effect.flatMap(handler(new Request(`https://example.com/${path}`)), readText)
      expect(yield* fetch('a')).toBe('1')
      expect(yield* fetch('b')).toBe('2')
      expect(yield* fetch('a')).toBe('1')
      expect(yield* fetch('c')).toBe('3')
      expect(yield* fetch('b')).toBe('4')
    }),
  )
  it.effect(
    'does not serve or overwrite a warm public entry on requests with credentials',
    Effect.fnUntraced(function* () {
      const { handler } = yield* fixture()
      const request = (headers: HeadersInit = {}) => handler(new Request('https://example.com/', { headers }))

      expect(yield* readText(yield* request())).toBe('1')
      expect(yield* readText(yield* request({ authorization: 'Bearer x' }))).toBe('2')
      expect(yield* readText(yield* request({ cookie: 'id=x' }))).toBe('3')

      const hit = yield* request()
      expect(yield* readText(hit)).toBe('1')
      expect(hit.headers.has('age')).toBe(true)
    }),
  )
  it.effect.each([
    { authorization: 'Bearer x' },
    { cookie: 'id=x' },
    { 'cache-control': 'no-cache' },
    { 'cache-control': 'no-store' },
    { pragma: 'no-cache' },
    { range: 'bytes=0-1' },
    { 'if-none-match': '"x"' },
    { 'if-modified-since': 'Wed, 01 Jan 2025 00:00:00 GMT' },
  ])(
    'bypasses sensitive or conditional request %j',
    Effect.fnUntraced(function* (headers) {
      const { handler } = yield* fixture()
      const request = () => new Request('https://example.com/', { headers })
      expect(yield* readText(yield* handler(request()))).toBe('1')
      expect(yield* readText(yield* handler(request()))).toBe('2')
    }),
  )
  it.effect.each(['POST', 'HEAD', 'QUERY'])(
    'bypasses %s methods',
    Effect.fnUntraced(function* (method) {
      const { handler, count } = yield* fixture()
      yield* handler(new Request('https://example.com/', { method }))
      yield* handler(new Request('https://example.com/', { method }))
      expect(count()).toBe(2)
    }),
  )
  it.effect.each([
    { 'cache-control': 'private' },
    { 'cache-control': 'no-store' },
    { 'cache-control': 'no-cache' },
    { 'cache-control': 'max-age=0' },
    { 'cache-control': 'max-age=1, max-age=2' },
    { 'set-cookie': 'id=x' },
    { expires: 'Thu, 01 Jan 1970 00:00:00 GMT' },
    { expires: 'Wed, 01 Jan 2031 00:00:00 GMT' },
    { vary: '*' },
    { vary: 'x-undeclared' },
    { 'content-type': 'text/event-stream' },
    { date: 'Tue, 31 Feb 2026 00:00:00 GMT' },
    { age: '9'.repeat(17) },
    { age: '0\n' },
    { vary: 'accept-language\n' },
    { vary: Array(65).fill('accept-language').join(',') },
  ])(
    'does not store unsafe response %j',
    Effect.fnUntraced(function* (headers) {
      let count = 0
      const cache = yield* ResponseCache.make(options)
      const handler = yield* webHandler(
        cache.middleware(Effect.sync(() => HttpServerResponse.text(String(++count), { headers }))),
      )
      yield* handler(new Request('https://example.com/'))
      expect(yield* readText(yield* handler(new Request('https://example.com/')))).toBe('2')
    }),
  )
  it.effect.each([
    HttpServerResponse.stream(Stream.make(new Uint8Array([1]))),
    HttpServerResponse.formData(new FormData()),
    HttpServerResponse.raw('raw'),
    HttpServerResponse.text('x'.repeat(101)),
    HttpServerResponse.setCookieUnsafe(HttpServerResponse.text('x'), 'id', 'secret'),
  ])(
    'never stores excluded body or cookie collection %#',
    Effect.fnUntraced(function* (response) {
      let count = 0
      const cache = yield* ResponseCache.make(options)
      const handler = yield* webHandler(
        cache.middleware(
          Effect.sync(() => {
            count++
            return response
          }),
        ),
      )
      yield* handler(new Request('https://example.com/'))
      yield* handler(new Request('https://example.com/'))
      expect(count).toBe(2)
    }),
  )
  it.effect(
    'clones stored bytes on insertion and each hit',
    Effect.fnUntraced(function* () {
      const bytes = new Uint8Array([1, 2])
      const cache = yield* ResponseCache.make(options)
      const handler = cache.middleware(Effect.succeed(HttpServerResponse.uint8Array(bytes)))
      const run = Effect.provideService(
        handler,
        HttpServerRequest.HttpServerRequest,
        HttpServerRequest.fromWeb(new Request('https://example.com/')),
      )
      yield* run
      bytes[0] = 9
      const first = yield* run
      if (first.body._tag !== 'Uint8Array') throw new Error('Expected bytes')
      expect([...first.body.body]).toEqual([1, 2])
      first.body.body[0] = 8
      const second = yield* run
      if (second.body._tag !== 'Uint8Array') throw new Error('Expected bytes')
      expect([...second.body.body]).toEqual([1, 2])
    }),
  )
  it.effect(
    'does not repopulate after invalidating an in-flight miss',
    Effect.fnUntraced(function* () {
      const cache = yield* ResponseCache.make(options)
      const started = yield* Deferred.make<void>()
      const release = yield* Deferred.make<void>()
      let count = 0
      const origin = Effect.gen(function* () {
        const value = ++count
        if (value === 1) {
          yield* Deferred.succeed(started, undefined)
          yield* Deferred.await(release)
        }
        return HttpServerResponse.text(String(value))
      })
      const request = HttpServerRequest.fromWeb(new Request('https://example.com/'))
      const run = Effect.provideService(cache.middleware(origin), HttpServerRequest.HttpServerRequest, request)
      const pending = yield* Effect.forkChild(run)
      yield* Deferred.await(started)
      yield* cache.invalidateAll
      const fresh = yield* run
      yield* Deferred.succeed(release, undefined)
      yield* Fiber.join(pending)
      const hit = yield* run
      expect(count).toBe(2)
      expect(yield* readText(HttpServerResponse.toWeb(hit))).toBe('2')
      expect(yield* readText(HttpServerResponse.toWeb(fresh))).toBe('2')
    }),
  )
  it.effect.each([false, true])(
    'expires subsecond-aged Date responses exactly at freshness boundary, delayed=%s',
    Effect.fnUntraced(function* (delayed) {
      yield* TestClock.setTime(delayed ? 500 : 999)
      const cache = yield* ResponseCache.make(options)
      let count = 0
      const handler = yield* webHandler(
        cache.middleware(
          Effect.gen(function* () {
            count++
            if (count === 1 && delayed) yield* TestClock.setTime(999)
            return HttpServerResponse.text(String(count), {
              headers: { date: 'Thu, 01 Jan 1970 00:00:00 GMT', 'cache-control': 'max-age=1' },
            })
          }),
        ),
      )
      const request = () => handler(new Request('https://example.com/'))
      const first = yield* request()
      expect(yield* readText(first)).toBe('1')
      const hit = yield* request()
      expect(yield* readText(hit)).toBe('1')
      expect(hit.headers.get('age')).toBe('0')
      yield* TestClock.setTime(1000)
      const expired = yield* request()
      expect(yield* readText(expired)).toBe('2')
    }),
  )
  it.effect.each([
    [1999.999, '1'],
    [4503599627370401000, '4503599627370401'],
  ] as const)(
    'emits integer Age for elapsed milliseconds %s',
    Effect.fnUntraced(function* ([elapsed, expected]) {
      const cache = yield* ResponseCache.make({ ...options, ttlMilliseconds: 1e20 })
      const handler = yield* webHandler(cache.middleware(Effect.succeed(HttpServerResponse.text('cached'))))
      const request = () => handler(new Request('https://example.com/'))
      yield* request()
      yield* TestClock.setTime(elapsed)
      const hit = yield* request()
      expect(yield* readText(hit)).toBe('cached')
      expect(hit.headers.get('age')).toBe(expected)
    }),
  )
  it.effect(
    'updates Age and expires the response at max-age',
    Effect.fnUntraced(function* () {
      const cache = yield* ResponseCache.make(options)
      let count = 0
      const handler = yield* webHandler(
        cache.middleware(
          Effect.sync(() =>
            HttpServerResponse.text(String(++count), { headers: { 'cache-control': 'max-age=4', age: '1' } }),
          ),
        ),
      )
      const request = () => handler(new Request('https://example.com/'))
      yield* request()
      yield* TestClock.setTime(2000)
      const hit = yield* request()
      expect(hit.headers.get('age')).toBe('3')
      expect(yield* readText(hit)).toBe('1')
      yield* TestClock.setTime(3000)
      const expired = yield* request()
      expect(yield* readText(expired)).toBe('2')
    }),
  )
})
