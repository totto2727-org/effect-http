import * as Control from '@totto2727/effect-http/cacheControl'
import * as ResponseCache from '@totto2727/effect-http/responseCache'
import { Effect, Exit, Result, Stream } from 'effect'
import { Cookies, HttpClientRequest, HttpServerRequest, HttpServerResponse } from 'effect/http'
import { TestClock } from 'effect/testing'

import plan from './cache.json' with { type: 'json' }
import { checkPacked, Divergence } from './packed.mjs'

checkPacked()
const same = (actual, expected, input) => {
  const key = (obj) =>
    JSON.stringify(obj, (_, v) =>
      v && typeof v === 'object' && !Array.isArray(v)
        ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => a.localeCompare(b)))
        : v,
    )
  if (key(actual) !== key(expected)) throw new Divergence({ actual, expected, input })
}
for (const { raw, want } of plan.parses) {
  const result = Control.parse(raw)
  same(
    Result.isSuccess(result)
      ? { ok: result.success }
      : {
          error: result.failure instanceof Control.ParseError ? 'ParseError' : 'wrong class',
          message: result.failure.reason,
        },
    want,
    raw,
  )
}
for (const { config, want } of plan.formats) {
  let actual
  try {
    actual = { ok: Control.format(config) }
  } catch (cause) {
    actual = { error: cause instanceof Control.ConfigError ? 'ConfigError' : 'wrong class', message: cause.message }
  }
  same(actual, want, config)
}
for (const { options, want } of plan.configs) {
  const exit = await Effect.runPromiseExit(ResponseCache.make(options))
  if (Exit.isSuccess(exit)) same({ ok: true }, want, options)
  else {
    const defect = Result.getOrThrow(Exit.findDefect(exit))
    same(
      { error: defect instanceof ResponseCache.ConfigError ? 'ConfigError' : 'wrong class', message: defect.message },
      want,
      options,
    )
  }
}
const response = ({ status, body, headers, cookie }) => {
  const opt = { status, headers }
  const r =
    body === null
      ? HttpServerResponse.empty(opt)
      : Array.isArray(body)
        ? HttpServerResponse.uint8Array(new Uint8Array(body), opt)
        : body === 'Raw'
          ? HttpServerResponse.raw('fixture', opt)
          : body === 'FormData'
            ? HttpServerResponse.formData(new FormData(), opt)
            : HttpServerResponse.stream(Stream.fail('A cache may not consume the fixture stream'), opt)
  return cookie ? HttpServerResponse.setCookieUnsafe(r, 'fixture', '1') : r
}
let reads = 0
await Effect.runPromise(
  Effect.gen(function* () {
    for (const { options, steps } of plan.caches) {
      const cache = yield* ResponseCache.make(options)
      for (const op of steps) {
        if (op.invalidate) {
          yield* cache.invalidateAll
          continue
        }
        reads++
        yield* TestClock.setTime(op.start)
        let origin = false
        const request = HttpServerRequest.fromClientRequest(
          HttpClientRequest.make(op.request.method)(op.request.original, { headers: op.request.headers }),
        )
        const out = yield* cache
          .middleware(
            Effect.gen(function* () {
              origin = true
              yield* TestClock.setTime(op.finish)
              return response(op.origin)
            }),
          )
          .pipe(Effect.provideService(HttpServerRequest.HttpServerRequest, request))
        const body =
          out.body._tag === 'Empty' ? null : out.body._tag === 'Uint8Array' ? [...out.body.body] : out.body._tag
        same(
          {
            status: out.status,
            body,
            cookie: !Cookies.isEmpty(out.cookies),
            origin,
            age: out.headers.age ?? null,
            vary: out.headers.vary ?? null,
            control: out.headers['cache-control'] ?? null,
          },
          op.want,
          op,
        )
        if (op.mutateReturned !== undefined) out.body.body[0] = op.mutateReturned
      }
    }
  }).pipe(Effect.provide(TestClock.layer())),
)
console.log(
  `${plan.parses.length} directive parses, ${plan.formats.length} formats, ${plan.configs.length} cache configurations, ${plan.caches.length} cache scenarios and ${reads} cache requests matched the Python/FSL port`,
)
