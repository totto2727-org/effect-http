import { describe, expect, expectTypeOf, it } from '@effect/vitest'
import { Data, Effect, FileSystem, Layer, Stream, String } from 'effect'
import * as Digest from 'effect/crypto/Digest'
import type * as Etag from 'effect/http/Etag'
import * as Headers from 'effect/http/Headers'
import * as HttpEffect from 'effect/http/HttpEffect'
import * as HttpMiddleware from 'effect/http/HttpMiddleware'
import * as HttpPlatform from 'effect/http/HttpPlatform'
import type * as HttpServerRequest from 'effect/http/HttpServerRequest'
import * as HttpServerResponse from 'effect/http/HttpServerResponse'

import * as ConditionalRequest from './conditionalRequest.ts'

const Tags = Data.taggedEnum<Etag.Etag>()
const etag = Tags.Strong({ value: 'a,b' })

describe('ConditionalRequest', () => {
  it('distinguishes parsed ETags from unchecked input without breaking Effect interoperability', () => {
    type ParsedEtag = NonNullable<ReturnType<typeof ConditionalRequest.parseEtag>>
    expectTypeOf<ParsedEtag>().toExtend<Etag.Etag>()
    expectTypeOf<string>().not.toExtend<ParsedEtag['value']>()
  })
  it('parses Effect tags and distinguishes weak and strong comparison', () => {
    expect(ConditionalRequest.parseEtag('W/"a,b"')).toEqual(Tags.Weak({ value: 'a,b' }))
    expect(ConditionalRequest.parseEtag('"bad\n"')).toBeUndefined()
    expect(ConditionalRequest.matches(etag, Tags.Weak({ value: 'a,b' }))).toBe(true)
    expect(ConditionalRequest.matches(etag, Tags.Weak({ value: 'a,b' }), true)).toBe(false)
  })
  it.each(['GET', 'HEAD'])('returns 304 for weak matching %s retrieval', (method) => {
    expect(ConditionalRequest.evaluate({ method, etag, headers: { 'if-none-match': '"other", W/"a,b"' } })).toBe(
      'NotModified',
    )
  })
  it('protects unsafe writes through pre-handler evaluation', () => {
    expect(ConditionalRequest.evaluate({ method: 'PUT', etag, headers: { 'if-match': 'W/"a,b"' } })).toBe(
      'PreconditionFailed',
    )
    expect(ConditionalRequest.evaluate({ method: 'PUT', etag, headers: { 'if-none-match': '*' } })).toBe(
      'PreconditionFailed',
    )
    expect(ConditionalRequest.evaluate({ method: 'PUT', exists: false, headers: { 'if-none-match': '*' } })).toBe(
      'Proceed',
    )
  })
  it('does not turn malformed lists into a match', () => {
    expect(ConditionalRequest.evaluate({ method: 'GET', etag, headers: { 'if-none-match': '"a,b",' } })).toBe('Proceed')
  })
  it.each(['"a,b", garbage', 'garbage, "a,b"', '"a,b",,"other"', '"a,b" , \t'])(
    'rejects an entire malformed list even when it contains a match: %s',
    (value) => {
      expect(ConditionalRequest.evaluate({ method: 'GET', etag, headers: { 'if-none-match': value } })).toBe('Proceed')
      expect(ConditionalRequest.evaluate({ method: 'PUT', etag, headers: { 'if-match': value } })).toBe(
        'PreconditionFailed',
      )
    },
  )
  it('accepts 64 quoted tags, including opaque commas, without accepting a 65th', () => {
    const allowed = Array(63).fill('"other"').concat('W/"a,b"').join(',')
    expect(ConditionalRequest.evaluate({ method: 'GET', etag, headers: { 'if-none-match': allowed } })).toBe(
      'NotModified',
    )
    expect(
      ConditionalRequest.evaluate({ method: 'GET', etag, headers: { 'if-none-match': `${allowed},"last"` } }),
    ).toBe('Proceed')
  })
  it('counts the entire ETag including quotes and the weak prefix at the byte limit', () => {
    const opaque = String.repeat(8188)('é')
    expect(ConditionalRequest.parseEtag(`W/"${opaque}"`)).toEqual(Tags.Weak({ value: opaque }))
    expect(ConditionalRequest.parseEtag(`W/"${opaque}x"`)).toBeUndefined()
    expect(ConditionalRequest.parseEtag(`"${opaque}xx"`)).toEqual(Tags.Strong({ value: `${opaque}xx` }))
    expect(ConditionalRequest.parseEtag('""')).toEqual(Tags.Strong({ value: '' }))
  })
  it.each(['"a,b", "bad tag"', '"a,b", "bad\ttag"', '"a,b", w/"other"', '"a,b", "\x7f"', '"a,b", "Ā"'])(
    'rejects a match followed by a token with invalid wire format: %s',
    (value) => {
      expect(ConditionalRequest.evaluate({ method: 'PUT', etag, headers: { 'if-match': value } })).toBe(
        'PreconditionFailed',
      )
    },
  )
  it('throws generated configuration errors rather than plain errors', () => {
    expect(() => ConditionalRequest.middleware({ maxBodyBytes: -1 })).toThrow(ConditionalRequest.ConfigError)
    expect(() =>
      ConditionalRequest.apply(
        HttpServerResponse.text('body'),
        { method: 'GET', headers: Headers.empty },
        {
          etag: Tags.Strong({ value: 'bad"tag' }),
        },
      ),
    ).toThrow(ConditionalRequest.ConfigError)
    expect(() =>
      ConditionalRequest.apply(
        HttpServerResponse.text('body'),
        { method: 'GET', headers: Headers.empty },
        {
          lastModified: new Date(NaN),
        },
      ),
    ).toThrow(ConditionalRequest.ConfigError)
  })
  it('gives If-None-Match precedence over modification time', () => {
    expect(
      ConditionalRequest.evaluate({
        method: 'GET',
        etag,
        lastModified: new Date('2020-01-01'),
        headers: { 'if-none-match': '"other"', 'if-modified-since': 'Wed, 01 Jan 2025 00:00:00 GMT' },
      }),
    ).toBe('Proceed')
  })
  it.each(['"a,b"\n', '"a,b"\r', '"' + 'x'.repeat(8192) + '"'])('rejects non-exact or oversized ETags %#', (value) => {
    expect(ConditionalRequest.parseEtag(value)).toBeUndefined()
  })
  it.each(['"a,b"\n', '\u00a0"a,b"', Array(65).fill('"a,b"').join(','), '"' + 'x'.repeat(8192) + '"'])(
    'never matches malformed or oversized lists %#',
    (value) => {
      expect(ConditionalRequest.evaluate({ method: 'GET', etag, headers: { 'if-none-match': value } })).toBe('Proceed')
    },
  )
  it.each([
    'Tue, 31 Feb 2026 00:00:00 GMT',
    'Mon, 01 Jan 2025 00:00:00 GMT',
    'Wed, 01 Jan 2025 00:00:00 GMT\n',
    'Wed, 01 Jan 2025 24:00:00 GMT',
  ])('ignores invalid HTTP dates %#', (value) => {
    expect(
      ConditionalRequest.evaluate({
        method: 'GET',
        lastModified: new Date('2020-01-01'),
        headers: { 'if-modified-since': value },
      }),
    ).toBe('Proceed')
  })
  it.each(['Sat, 01 Jan 0000 00:00:00 GMT', 'Mon, 01 Jan 0001 00:00:00 GMT', 'Thu, 01 Jan 0099 00:00:00 GMT'])(
    'ignores low-year preconditions without broadening the accepted date grammar: %s',
    (value) => {
      expect(
        ConditionalRequest.evaluate({
          method: 'PUT',
          lastModified: new Date('2020-01-01'),
          headers: { 'if-unmodified-since': value },
        }),
      ).toBe('Proceed')
    },
  )
  it.each([
    ['GET', 'if-none-match', 304],
    ['PUT', 'if-match', 412],
  ] as const)('preserves response cookies on %s conditional responses', async (method, name, status) => {
    const response = HttpServerResponse.setCookieUnsafe(
      HttpServerResponse.text('body', { headers: { etag: '"existing"', 'content-encoding': 'gzip' } }),
      'session',
      'value',
    )
    const handler = HttpEffect.toWebHandler(
      Effect.succeed(
        ConditionalRequest.apply(response, {
          method,
          headers: Headers.fromInput({ [name]: name === 'if-match' ? '"other"' : '"existing"' }),
        }),
      ),
    )
    const result = await handler(new Request('https://example.com/', { method }))
    expect(result.status).toBe(status)
    expect(result.headers.get('set-cookie')).toContain('session=value')
    expect(result.headers.get('content-encoding')).toBe(status === 304 ? 'gzip' : null)
    expect(await result.text()).toBe('')
  })
})

const TestHttpServices = Layer.merge(
  Digest.layerWebCrypto,
  HttpPlatform.layer.pipe(Layer.provide(FileSystem.layerNoop({}))),
)
type TestHttpServices = Layer.Success<typeof TestHttpServices>
type HandlerRequirements = TestHttpServices | HttpServerRequest.HttpServerRequest
const webHandler = Effect.fnUntraced(function* (
  app: Effect.Effect<HttpServerResponse.HttpServerResponse, never, HandlerRequirements>,
) {
  const context = yield* Effect.context<TestHttpServices>()
  const handler = HttpEffect.toWebHandlerWith<TestHttpServices, HandlerRequirements>(context)(app)
  return (request: Request) => Effect.promise(() => handler(request))
})

const readText = (response: Response) => Effect.promise(() => response.text())

it.layer(TestHttpServices)('ConditionalRequest HTTP middleware', (it) => {
  it.effect(
    'uses the canonical Last-Modified date in a real conditional HTTP response',
    Effect.fnUntraced(function* () {
      const lastModified = 'Wed, 01 Jan 2025 00:00:00 GMT'
      const handler = yield* webHandler(
        ConditionalRequest.middleware({ maxBodyBytes: 0 })(
          Effect.succeed(HttpServerResponse.text('body', { headers: { 'last-modified': lastModified } })),
        ),
      )
      const request = (date: string) =>
        handler(new Request('https://example.com/', { headers: { 'if-modified-since': date } }))
      const matched = yield* request(lastModified)
      expect(matched.status).toBe(304)
      expect(matched.headers.get('last-modified')).toBe(lastModified)
      expect((yield* request('Thu, 01 Jan 2025 00:00:00 GMT')).status).toBe(200)
    }),
  )
  it.effect(
    'gives a matching If-Match precedence over an older If-Unmodified-Since in HTTP responses',
    Effect.fnUntraced(function* () {
      const handler = yield* webHandler(
        ConditionalRequest.middleware({ maxBodyBytes: 0 })(
          Effect.succeed(
            HttpServerResponse.text('body', {
              headers: { etag: '"current"', 'last-modified': 'Wed, 01 Jan 2025 00:00:00 GMT' },
            }),
          ),
        ),
      )
      const headers = { 'if-unmodified-since': 'Tue, 31 Dec 2024 00:00:00 GMT' }
      const request = (headers: HeadersInit) => handler(new Request('https://example.com/', { headers }))

      const matched = yield* request({ ...headers, 'if-match': '"current"' })
      expect(matched.status).toBe(200)
      expect(yield* readText(matched)).toBe('body')

      const outdated = yield* request(headers)
      expect(outdated.status).toBe(412)
      expect(yield* readText(outdated)).toBe('')
    }),
  )
  it.effect(
    'does not invent an empty-body tag for HEAD',
    Effect.fnUntraced(function* () {
      const handler = yield* webHandler(
        ConditionalRequest.middleware({ maxBodyBytes: 10 })(Effect.succeed(HttpServerResponse.empty({ status: 200 }))),
      )
      const response = yield* handler(
        new Request('https://example.com/', {
          method: 'HEAD',
          headers: { 'if-none-match': '"e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"' },
        }),
      )
      expect(response.status).toBe(200)
      expect(response.headers.get('etag')).toBeNull()
    }),
  )
  it.effect(
    'applies explicit validators on HEAD without hashing',
    Effect.fnUntraced(function* () {
      const handler = yield* webHandler(
        ConditionalRequest.middleware({ maxBodyBytes: 10 })(
          Effect.succeed(HttpServerResponse.empty({ status: 200, headers: { etag: '"get-representation"' } })),
        ),
      )
      expect(
        (yield* handler(
          new Request('https://example.com/', { method: 'HEAD', headers: { 'if-none-match': '"get-representation"' } }),
        )).status,
      ).toBe(304)
    }),
  )
  it.effect(
    'validates final representations after real Effect compression',
    Effect.fnUntraced(function* () {
      const handler = yield* webHandler(
        Effect.succeed(HttpServerResponse.text('compress me '.repeat(100))).pipe(
          ConditionalRequest.middleware({ maxBodyBytes: 4096 }),
          HttpMiddleware.compression({ minSize: 0, algorithms: ['gzip'] }),
        ),
      )
      const identity = yield* handler(
        new Request('https://example.com/', { headers: { 'accept-encoding': 'identity' } }),
      )
      const tag = identity.headers.get('etag')
      expect(tag).toMatch(/^"[a-f0-9]{64}"$/)
      const compressed = yield* handler(
        new Request('https://example.com/', { headers: { 'accept-encoding': 'gzip', 'if-none-match': tag ?? '' } }),
      )
      expect(compressed.status).toBe(200)
      expect(compressed.headers.get('content-encoding')).toBe('gzip')
      expect(compressed.headers.get('vary')).toContain('Accept-Encoding')
      expect(compressed.headers.get('etag')).toBeNull()
      expect((yield* Effect.promise(() => compressed.arrayBuffer())).byteLength).toBeGreaterThan(0)
      const unchanged = yield* handler(
        new Request('https://example.com/', { headers: { 'accept-encoding': 'identity', 'if-none-match': tag ?? '' } }),
      )
      expect(unchanged.status).toBe(304)
      expect(unchanged.headers.get('vary')).toContain('Accept-Encoding')
    }),
  )
  it.effect(
    'preserves compression metadata for explicit weak validators on a compressed 304',
    Effect.fnUntraced(function* () {
      const handler = yield* webHandler(
        Effect.succeed(HttpServerResponse.text('compress me '.repeat(100), { headers: { etag: 'W/"shared"' } })).pipe(
          ConditionalRequest.middleware({ maxBodyBytes: 4096 }),
          HttpMiddleware.compression({ minSize: 0, algorithms: ['gzip'] }),
        ),
      )
      const response = yield* handler(
        new Request('https://example.com/', { headers: { 'accept-encoding': 'gzip', 'if-none-match': 'W/"shared"' } }),
      )
      expect(response.status).toBe(304)
      expect(response.headers.get('content-encoding')).toBe('gzip')
      expect(response.headers.get('vary')).toContain('Accept-Encoding')
      expect(yield* readText(response)).toBe('')
    }),
  )
  it.effect(
    'hashes bounded in-memory bytes with the caller-provided crypto service and preserves 304 metadata',
    Effect.fnUntraced(function* () {
      const handler = yield* webHandler(
        ConditionalRequest.middleware({ maxBodyBytes: 10 })(
          Effect.succeed(
            HttpServerResponse.text('hello', {
              headers: { 'cache-control': 'public, max-age=60', vary: 'accept', 'content-location': '/x' },
            }),
          ),
        ),
      )
      const first = yield* handler(new Request('https://example.com/'))
      const value = first.headers.get('etag')
      expect(value).toMatch(/^"[a-f0-9]{64}"$/)
      const response = yield* handler(
        new Request('https://example.com/', { headers: { 'if-none-match': value ?? '' } }),
      )
      expect(response.status).toBe(304)
      expect(yield* readText(response)).toBe('')
      expect(response.headers.get('cache-control')).toBe('public, max-age=60')
      expect(response.headers.get('vary')).toBe('accept')
      expect(response.headers.get('content-location')).toBe('/x')
      expect(response.headers.get('content-length')).toBeNull()
    }),
  )
  it.effect(
    'respects an existing validator',
    Effect.fnUntraced(function* () {
      const handler = yield* webHandler(
        ConditionalRequest.middleware({ maxBodyBytes: 1 })(
          Effect.succeed(HttpServerResponse.text('hello', { headers: { etag: '"existing"' } })),
        ),
      )
      expect(
        (yield* handler(new Request('https://example.com/', { headers: { 'if-none-match': '"existing"' } }))).status,
      ).toBe(304)
    }),
  )
  it.effect.each([
    HttpServerResponse.text('oversized'),
    HttpServerResponse.stream(Stream.make(new Uint8Array([1]))),
    HttpServerResponse.formData(new FormData()),
    HttpServerResponse.raw('raw'),
  ])(
    'does not hash excluded body %#',
    Effect.fnUntraced(function* (response) {
      const handler = yield* webHandler(ConditionalRequest.middleware({ maxBodyBytes: 1 })(Effect.succeed(response)))
      const result = yield* handler(new Request('https://example.com/'))
      expect(result.headers.get('etag')).toBeNull()
      yield* Effect.promise(() => result.arrayBuffer())
    }),
  )
})
