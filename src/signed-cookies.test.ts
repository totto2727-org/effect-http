import { describe, expect, live, test } from '@effect/vitest'
import { Effect, Layer, Option, Result } from 'effect'
import { Mac, SecureRandom } from 'effect/crypto'
import { HttpEffect, HttpServerResponse } from 'effect/http'

import * as SignedCookies from './signed-cookies.ts'

const textEncoder = new TextEncoder()
// oxlint-disable-next-line rules/no-effect-provide -- The test harness composes WebCrypto Mac over SecureRandom.
const macLayer = Mac.layerWebCrypto.pipe(Layer.provide(SecureRandom.layerWebCrypto))

const makeKey = (secret: string): Effect.Effect<Mac.Key, unknown> => Mac.key(Mac.hmacSha256, textEncoder.encode(secret))

describe('signedCookies sign and verify', () => {
  test('throws ConfigError when verification key ring is empty', () => {
    expect(() => SignedCookies.verify('session', 'v1.a.b', [])).toThrow(SignedCookies.ConfigError)
    expect(() => SignedCookies.read('session', [])).toThrow(SignedCookies.ConfigError)
  })

  live('signs, verifies, supports key rotation, and prevents cross-cookie substitution', () =>
    Effect.gen(function* () {
      const oldKey = yield* makeKey('old-secret-key-0123456789')
      const newKey = yield* makeKey('new-secret-key-0123456789')
      const signed = yield* SignedCookies.sign('session', 'user.42:日本語', oldKey)

      const rotated = yield* SignedCookies.verify('session', signed, [newKey, oldKey])
      const wrongName = yield* SignedCookies.verify('other', signed, [oldKey])
      const wrongKey = yield* SignedCookies.verify('session', signed, [newKey])
      const malformed = yield* SignedCookies.verify('session', 'not-a-valid-envelope', [oldKey])

      expect({
        malformed,
        rotated,
        wrongKey,
        wrongName,
      }).toStrictEqual({
        malformed: Result.fail({ reason: 'malformed' }),
        rotated: Result.succeed('user.42:日本語'),
        wrongKey: Result.fail({ reason: 'invalid-signature' }),
        wrongName: Result.fail({ reason: 'invalid-signature' }),
      })
    }).pipe(
      // oxlint-disable-next-line rules/no-effect-provide -- The test harness provides WebCrypto Mac.
      Effect.provide(macLayer),
    ),
  )

  live('sets and reads signed cookies across HTTP Web requests', () =>
    Effect.gen(function* () {
      const key = yield* makeKey('cookie-secret-key-0123456789')
      const setApp = SignedCookies.set(
        HttpServerResponse.text('ok'),
        {
          name: 'session',
          options: { httpOnly: true, path: '/', sameSite: 'lax', secure: true },
          value: 'alice',
        },
        key,
      ).pipe(
        // oxlint-disable-next-line rules/no-effect-provide -- The test harness provides WebCrypto Mac.
        Effect.provide(macLayer),
      )
      const readApp = Effect.map(SignedCookies.read('session', [key]), (value) =>
        HttpServerResponse.text(Option.getOrElse(value, () => 'none')),
      ).pipe(
        // oxlint-disable-next-line rules/no-effect-provide -- The test harness provides WebCrypto Mac.
        Effect.provide(macLayer),
      )

      const setHandler = HttpEffect.toWebHandler(setApp)
      const readHandler = HttpEffect.toWebHandler(readApp)
      const written = yield* Effect.promise(async () => setHandler(new Request('https://example.com/')))
      const cookieHeader = (written.headers.get('set-cookie') ?? '').split(';')[0] ?? ''

      const verified = yield* Effect.promise(async () =>
        readHandler(new Request('https://example.com/', { headers: { cookie: cookieHeader } })),
      )
      const tampered = yield* Effect.promise(async () =>
        readHandler(new Request('https://example.com/', { headers: { cookie: `${cookieHeader}x` } })),
      )

      expect({
        tamperedBody: yield* Effect.promise(async () => tampered.text()),
        verifiedBody: yield* Effect.promise(async () => verified.text()),
      }).toStrictEqual({
        tamperedBody: 'none',
        verifiedBody: 'alice',
      })
    }),
  )
})
