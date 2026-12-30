import { describe, expect, live, test } from '@effect/vitest'
import { Effect, Option } from 'effect'
import { HttpEffect, HttpServerResponse } from 'effect/http'

import * as TrailingSlash from './trailing-slash.ts'

describe('trailingSlash resolveLocation', () => {
  test('trims trailing slashes while preserving query strings and excluding root or unsafe targets', () => {
    expect({
      alreadyTrimmed: TrailingSlash.resolveLocation('/docs', 'trim'),
      multipleSlashes: TrailingSlash.resolveLocation('/docs///?q=1', 'trim'),
      protocolRelative: TrailingSlash.resolveLocation('//evil.example/', 'trim'),
      root: TrailingSlash.resolveLocation('/', 'trim'),
      withQuery: TrailingSlash.resolveLocation('/docs/?a=1&b=2', 'trim'),
    }).toStrictEqual({
      alreadyTrimmed: Option.none(),
      multipleSlashes: Option.some('/docs?q=1'),
      protocolRelative: Option.none(),
      root: Option.none(),
      withQuery: Option.some('/docs?a=1&b=2'),
    })
  })

  test('appends trailing slashes while preserving query strings and excluding root', () => {
    expect({
      alreadyAppended: TrailingSlash.resolveLocation('/docs/', 'append'),
      root: TrailingSlash.resolveLocation('/', 'append'),
      withQuery: TrailingSlash.resolveLocation('/docs?a=1', 'append'),
    }).toStrictEqual({
      alreadyAppended: Option.none(),
      root: Option.none(),
      withQuery: Option.some('/docs/?a=1'),
    })
  })
})

describe('trailingSlash middleware', () => {
  live('redirects GET/HEAD requests and passes through non-eligible methods or canonical paths', () =>
    Effect.gen(function* () {
      const handler = HttpEffect.toWebHandler(
        Effect.succeed(HttpServerResponse.text('ok')).pipe(TrailingSlash.middleware({ mode: 'trim' })),
      )
      const redirected = yield* Effect.promise(async () => handler(new Request('https://example.com/docs/?page=2')))
      const canonical = yield* Effect.promise(async () => handler(new Request('https://example.com/docs?page=2')))
      const post = yield* Effect.promise(async () =>
        handler(new Request('https://example.com/docs/', { method: 'POST' })),
      )

      expect({
        canonicalStatus: canonical.status,
        location: redirected.headers.get('location'),
        postStatus: post.status,
        redirectedStatus: redirected.status,
      }).toStrictEqual({
        canonicalStatus: 200,
        location: '/docs?page=2',
        postStatus: 200,
        redirectedStatus: 308,
      })
    }),
  )
})
