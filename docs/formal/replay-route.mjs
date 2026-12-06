import * as Accepts from '@totto2727/effect-http/accepts'
import * as CacheControl from '@totto2727/effect-http/cacheControl'
import * as Conditional from '@totto2727/effect-http/conditionalRequest'
import * as Csrf from '@totto2727/effect-http/csrf'
import * as ResponseCache from '@totto2727/effect-http/responseCache'
import * as Secure from '@totto2727/effect-http/secureHeaders'
import { Effect, Layer, Option } from 'effect'
import { Digest } from 'effect/crypto'
import { HttpRouter, HttpServerRequest, HttpServerResponse } from 'effect/http'
import { TestClock } from 'effect/testing'

import { checkPacked, Divergence, reachablePrefixes } from './packed.mjs'
import plan from './route.json' with { type: 'json' }

checkPacked()
const same = (actual, expected) => {
  if (!Object.is(actual, expected)) throw new Divergence({ actual, expected })
}
same(plan.spec, 'PublicRoute')
same(plan.result, 'conformance')
const prefixes = reachablePrefixes(plan, 16)
const language = { English: 'en', Japanese: 'ja' }
const payload = { Cold: '', EnBody: 'en', JaBody: 'ja' }
const tags = {
  English: '"dbd3a49d0d906b4ed9216b73330d2fb080ef2f758c12f3885068222e5e17151c"',
  Japanese: '"3702fc1866630796050c50e9c829bd32fde7cc4c883f28e3e4ca430307c485b0"',
}
const status = { Representation: 200, Written: 204, Forbidden: 403, Unchanged: 304 }
const url = 'https://route.example/resource'
let webRequests = 0
const replay = Effect.fn('publicRoute.replay')(function* (vector, probe, context) {
  yield* TestClock.setTime(0)
  const cache = yield* ResponseCache.make({
    publicRoute: true,
    capacity: 1,
    vary: ['accept-language'],
    maxBodyBytes: 2,
    ttlMilliseconds: 10000,
  })
  let calls = 0
  const origin = Effect.gen(function* () {
    calls++
    const request = yield* HttpServerRequest.HttpServerRequest
    if (request.method === 'POST') return HttpServerResponse.empty({ status: 204 })
    const choice = yield* Accepts.negotiateEffect('language', ['en', 'ja'])
    return HttpServerResponse.text(
      Option.getOrElse(choice, () => 'unavailable'),
      { headers: { vary: 'Accept-Language', 'x-powered-by': 'fixture' } },
    )
  }).pipe(
    CacheControl.middleware({ public: true, maxAge: 1 }),
    cache.middleware,
    Conditional.middleware({ maxBodyBytes: 2 }),
    Csrf.middleware(),
    Secure.middleware(),
  )
  const { handler, dispose } = HttpRouter.toWebHandler(
    HttpRouter.addAll([HttpRouter.route('GET', '/resource', origin), HttpRouter.route('POST', '/resource', origin)]),
    { disableLogger: true },
  )
  const request = ({ choice, kind }) => {
    const extra = {
      Ordinary: {},
      Authenticated: { authorization: 'fixture' },
      CookieBearing: { cookie: 'test=1' },
      MatchingTag: { 'if-none-match': `W/${tags[choice]}` },
      WrongTag: { 'if-none-match': '"different"' },
      AllowedWrite: { origin: 'https://route.example' },
      DeniedWrite: {},
    }[kind]
    webRequests++
    return handler(
      new Request(url, {
        method: kind.endsWith('Write') ? 'POST' : 'GET',
        headers: { 'accept-language': language[choice], ...extra },
      }),
      context,
    )
  }
  yield* Effect.gen(function* () {
    for (const { action, outcome } of [...prefixes.get(vector.state), vector]) {
      if (action.name === 'invalidate') {
        yield* cache.invalidateAll
        continue
      }
      if (action.name === 'advanceOneSecond') {
        yield* TestClock.adjust(1000)
        continue
      }
      same(action.name, 'request')
      const before = calls
      const { response, body, delivery } = outcome.state
      const result = yield* Effect.promise(() => request(action.params))
      same(calls - before, delivery === 'RanOrigin' ? 1 : 0)
      same(result.status, status[response])
      same(yield* Effect.promise(() => result.text()), payload[body])
      same(result.headers.get('age'), delivery === 'UsedCache' ? '0' : null)
      same(
        result.headers.get('etag'),
        response === 'Representation' || response === 'Unchanged' ? tags[action.params.choice] : null,
      )
      same(result.headers.get('cache-control'), response === 'Forbidden' ? 'no-store' : 'public, max-age=1')
      same(result.headers.get('x-content-type-options'), 'nosniff')
      same(result.headers.get('x-powered-by'), null)
      const vary = result.headers.get('vary').toLowerCase()
      same(
        vary,
        response === 'Written' || response === 'Forbidden'
          ? 'origin, sec-fetch-site'
          : 'accept-language, origin, sec-fetch-site',
      )
    }
    // A miss changes a capacity-one cache. Replay each prefix separately for each probe.
    const before = calls
    const result = yield* Effect.promise(() => request({ choice: probe, kind: 'Ordinary' }))
    const hit = payload[vector.outcome.state.resident] === language[probe]
    same(calls - before, hit ? 0 : 1)
    same(result.headers.get('age'), hit ? '0' : null)
    same(yield* Effect.promise(() => result.text()), language[probe])
  }).pipe(Effect.ensuring(Effect.promise(dispose)))
})
await Effect.runPromise(
  Effect.gen(function* () {
    const context = yield* Effect.context()
    for (const vector of plan.vectors)
      for (const probe of Object.keys(language)) {
        yield* replay(vector, probe, context).pipe(
          Effect.tapCause((cause) => Effect.sync(() => console.error({ vector, probe, cause }))),
        )
      }
  }).pipe(Effect.provide(Layer.merge(TestClock.layer(), Digest.layerWebCrypto))),
)
console.log(`${plan.states.length} states, ${plan.vectors.length} FSL transitions, ${webRequests} Web requests agreed`)
