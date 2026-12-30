import { describe, expect, live, test } from '@effect/vitest'
import { Effect, Option, Ref, Result, Schema } from 'effect'
import { HttpServerRequest, HttpServerResponse } from 'effect/http'

import * as IpRestriction from './ip-restriction.ts'

const decodeConfig = Schema.decodeUnknownResult(IpRestriction.ConfigSchema)

const requestWithAddress = (
  remoteAddress: Option.Option<string>,
  peerAddress: Option.Option<string> = remoteAddress,
): HttpServerRequest.HttpServerRequest =>
  HttpServerRequest.fromWeb(new Request('https://example.com/')).modify({ peerAddress, remoteAddress })

describe('ipRestriction policy compilation and pure decisions', () => {
  test('validates rules at startup and rejects invalid CIDR inputs', () => {
    const decoded = decodeConfig({
      allowList: ['192.0.2.0/24'],
      source: 'remote',
    })
    expect(Result.isSuccess(decoded)).toBe(true)
    expect(() => IpRestriction.compile({ allowList: ['not-an-ip'] })).toThrow(IpRestriction.ConfigError)
    expect(() => IpRestriction.compile({ denyList: ['192.0.2.0/99'] })).toThrow(IpRestriction.ConfigError)
  })

  test('fails closed on missing, malformed, or empty allow-list addresses', () => {
    const emptyPolicy = IpRestriction.compile()
    expect({
      emptyAllow: IpRestriction.decide(emptyPolicy, Option.some('192.0.2.1')),
      invalid: IpRestriction.decide(emptyPolicy, Option.some('bad-ip')),
      missing: IpRestriction.decide(emptyPolicy, Option.none()),
    }).toStrictEqual({
      emptyAllow: { allowed: false, reason: 'not-allowed' },
      invalid: { allowed: false, reason: 'invalid-address' },
      missing: { allowed: false, reason: 'missing-address' },
    })
  })

  test('evaluates deny rules before allow rules and canonicalizes IPv4-mapped IPv6', () => {
    const policy = IpRestriction.compile({
      allowList: ['192.0.2.0/24', '2001:db8::/32'],
      denyList: ['192.0.2.10'],
    })
    expect({
      allowedV4: IpRestriction.decide(policy, Option.some('192.0.2.42')),
      allowedV6: IpRestriction.decide(policy, Option.some('2001:db8::1')),
      deniedOverride: IpRestriction.decide(policy, Option.some('192.0.2.10')),
      mappedAllowed: IpRestriction.decide(policy, Option.some('::ffff:192.0.2.42')),
      mappedDenied: IpRestriction.decide(policy, Option.some('::ffff:192.0.2.10')),
    }).toStrictEqual({
      allowedV4: { allowed: true },
      allowedV6: { allowed: true },
      deniedOverride: { allowed: false, reason: 'denied' },
      mappedAllowed: { allowed: true },
      mappedDenied: { allowed: false, reason: 'denied' },
    })
  })

  test('supports deny-only mode when allowEmptyAllowList is true', () => {
    const policy = IpRestriction.compile({ allowEmptyAllowList: true, denyList: ['198.51.100.0/24'] })
    expect({
      allowed: IpRestriction.decide(policy, Option.some('203.0.113.5')),
      denied: IpRestriction.decide(policy, Option.some('198.51.100.5')),
    }).toStrictEqual({
      allowed: { allowed: true },
      denied: { allowed: false, reason: 'denied' },
    })
  })
})

describe('ipRestriction middleware', () => {
  live('blocks disallowed requests before handler execution and respects source selection', () =>
    Effect.gen(function* () {
      const calls = yield* Ref.make(0)
      const handler = Effect.as(
        Ref.update(calls, (count) => count + 1),
        HttpServerResponse.text('ok'),
      )
      const remoteApp = handler.pipe(IpRestriction.middleware({ allowList: ['192.0.2.0/24'] }))
      const peerApp = handler.pipe(IpRestriction.middleware({ allowList: ['192.0.2.0/24'], source: 'peer' }))

      // oxlint-disable-next-line rules/no-effect-provide -- The test harness provides a synthetic HttpServerRequest.
      const denied = yield* Effect.provideService(
        remoteApp,
        HttpServerRequest.HttpServerRequest,
        requestWithAddress(Option.some('203.0.113.9')),
      )
      // oxlint-disable-next-line rules/no-effect-provide -- The test harness provides a synthetic HttpServerRequest.
      const allowed = yield* Effect.provideService(
        remoteApp,
        HttpServerRequest.HttpServerRequest,
        requestWithAddress(Option.some('192.0.2.9')),
      )
      // oxlint-disable-next-line rules/no-effect-provide -- The test harness provides a synthetic HttpServerRequest.
      const peerDenied = yield* Effect.provideService(
        peerApp,
        HttpServerRequest.HttpServerRequest,
        requestWithAddress(Option.some('192.0.2.9'), Option.some('203.0.113.9')),
      )

      expect({
        allowedStatus: allowed.status,
        calls: yield* Ref.get(calls),
        deniedStatus: denied.status,
        peerDeniedStatus: peerDenied.status,
      }).toStrictEqual({
        allowedStatus: 200,
        calls: 1,
        deniedStatus: 403,
        peerDeniedStatus: 403,
      })
    }),
  )
})
