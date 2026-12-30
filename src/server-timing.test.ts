import { describe, expect, live, test } from '@effect/vitest'
import { Effect } from 'effect'
import { HttpEffect, HttpServerResponse } from 'effect/http'

import * as ServerTiming from './server-timing.ts'

describe('serverTiming format', () => {
  test('formats valid metrics and escapes descriptions', () => {
    expect(ServerTiming.format([{ description: 'Primary "DB"', duration: 12.34, name: 'db' }, { name: 'cache' }])).toBe(
      String.raw`db;dur=12.3;desc="Primary \"DB\"", cache`,
    )
  })

  test('rejects invalid metric names, negative durations, and control characters', () => {
    expect(() => ServerTiming.format([{ name: 'bad name' }])).toThrow(ServerTiming.ConfigError)
    expect(() => ServerTiming.format([{ duration: -1, name: 'db' }])).toThrow(ServerTiming.ConfigError)
    expect(() => ServerTiming.format([{ description: 'line\nbreak', name: 'db' }])).toThrow(ServerTiming.ConfigError)
  })
})

describe('serverTiming middleware', () => {
  live('records measured effects and emits a Server-Timing header without leaking across requests', () =>
    Effect.gen(function* () {
      const app = Effect.gen(function* () {
        const value = yield* ServerTiming.measure('db', Effect.succeed('ok'), 'Query')
        return HttpServerResponse.text(value)
      }).pipe(ServerTiming.middleware())

      const handler = HttpEffect.toWebHandler(app)
      const first = yield* Effect.promise(async () => handler(new Request('https://example.com/')))
      const second = yield* Effect.promise(async () => handler(new Request('https://example.com/')))
      const firstHeader = first.headers.get('server-timing') ?? ''
      const secondHeader = second.headers.get('server-timing') ?? ''

      expect({
        firstMatches: /^db;dur=\d+(?:\.\d)?;desc="Query"$/u.test(firstHeader),
        secondMatches: /^db;dur=\d+(?:\.\d)?;desc="Query"$/u.test(secondHeader),
      }).toStrictEqual({
        firstMatches: true,
        secondMatches: true,
      })
    }),
  )
})
