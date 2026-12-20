import { describe, expect, live, test } from '@effect/vitest'
import { Effect, Option } from 'effect'
import { SecureRandom } from 'effect/crypto'
import { HttpEffect, HttpServerResponse } from 'effect/http'

import * as RequestId from './request-id.ts'

describe('requestId validation and configuration', () => {
  test('validates incoming values against character and length limits', () => {
    expect({
      combined: RequestId.parseIncoming('a, b'),
      empty: RequestId.parseIncoming('   '),
      missing: RequestId.parseIncoming(undefined),
      overlong: RequestId.parseIncoming('abcdef', 5),
      valid: RequestId.parseIncoming('req_123-abc.4'),
    }).toStrictEqual({
      combined: Option.none(),
      empty: Option.none(),
      missing: Option.none(),
      overlong: Option.none(),
      valid: Option.some('req_123-abc.4'),
    })
  })

  test('rejects invalid header names and non-positive maxLength', () => {
    expect(() => RequestId.middleware({ headerName: 'bad header' })).toThrow(RequestId.ConfigError)
    expect(() => RequestId.middleware({ maxLength: 0 })).toThrow(RequestId.ConfigError)
  })
})

describe('requestId middleware', () => {
  live('generates a fresh UUID per request, provides RequestId service, and attaches header', () =>
    Effect.gen(function* () {
      const app = Effect.gen(function* () {
        const id = yield* RequestId.RequestId
        return HttpServerResponse.text(id)
      }).pipe(
        RequestId.middleware(),
        // oxlint-disable-next-line rules/no-effect-provide -- The test harness provides WebCrypto SecureRandom.
        Effect.provide(SecureRandom.layerWebCrypto),
      )
      const handler = HttpEffect.toWebHandler(app)
      const first = yield* Effect.promise(async () => handler(new Request('https://example.com/')))
      const second = yield* Effect.promise(async () => handler(new Request('https://example.com/')))
      const firstBody = yield* Effect.promise(async () => first.text())
      const secondBody = yield* Effect.promise(async () => second.text())

      expect({
        distinct: firstBody !== secondBody,
        firstHeaderMatches: first.headers.get('x-request-id') === firstBody,
        secondHeaderMatches: second.headers.get('x-request-id') === secondBody,
      }).toStrictEqual({
        distinct: true,
        firstHeaderMatches: true,
        secondHeaderMatches: true,
      })
    }),
  )

  live('accepts valid incoming IDs only when opted in and rejects invalid ones', () =>
    Effect.gen(function* () {
      const app = Effect.gen(function* () {
        const id = yield* RequestId.RequestId
        return HttpServerResponse.text(id)
      }).pipe(
        RequestId.middleware({ acceptIncoming: true, maxLength: 16 }),
        // oxlint-disable-next-line rules/no-effect-provide -- The test harness provides WebCrypto SecureRandom.
        Effect.provide(SecureRandom.layerWebCrypto),
      )
      const handler = HttpEffect.toWebHandler(app)
      const accepted = yield* Effect.promise(async () =>
        handler(new Request('https://example.com/', { headers: { 'x-request-id': 'upstream-1' } })),
      )
      const rejected = yield* Effect.promise(async () =>
        handler(new Request('https://example.com/', { headers: { 'x-request-id': 'bad, id' } })),
      )
      const acceptedBody = yield* Effect.promise(async () => accepted.text())
      const rejectedBody = yield* Effect.promise(async () => rejected.text())

      expect({
        acceptedBody,
        acceptedHeader: accepted.headers.get('x-request-id'),
        rejectedReplaced: rejectedBody !== 'bad, id' && rejected.headers.get('x-request-id') === rejectedBody,
      }).toStrictEqual({
        acceptedBody: 'upstream-1',
        acceptedHeader: 'upstream-1',
        rejectedReplaced: true,
      })
    }),
  )
})
