import * as Control from '@totto2727/effect-http/cacheControl'
import * as Conditional from '@totto2727/effect-http/conditionalRequest'
import * as Csrf from '@totto2727/effect-http/csrf'
import * as ResponseCache from '@totto2727/effect-http/responseCache'
import * as Secure from '@totto2727/effect-http/secureHeaders'
import { Data, Effect, Exit, Result } from 'effect'
import { Digest } from 'effect/crypto'
import { HttpServerRequest, HttpServerResponse } from 'effect/http'

import { checkPacked, Divergence } from './packed.mjs'

checkPacked()
class HandlerFailure extends Data.TaggedError('HandlerFailure') {}
const sentinel = new HandlerFailure()
const need = (ok, label) => {
  if (!ok) throw new Divergence({ label })
}
const request = HttpServerRequest.fromWeb(new Request('https://failures.example/'))
const run = (effect) =>
  Effect.runPromise(
    effect.pipe(
      Effect.provideService(HttpServerRequest.HttpServerRequest, request),
      Effect.provide(Digest.layerWebCrypto),
    ),
  )
const cache = await Effect.runPromise(
  ResponseCache.make({ publicRoute: true, capacity: 1, maxBodyBytes: 2, ttlMilliseconds: 1000, vary: [] }),
)
const all = (e) =>
  e.pipe(
    Control.middleware({ public: true }),
    cache.middleware,
    Conditional.middleware({ maxBodyBytes: 2 }),
    Csrf.middleware(),
    Secure.middleware(),
  )
for (const apply of [
  Control.middleware({ public: true }),
  cache.middleware,
  Conditional.middleware({ maxBodyBytes: 2 }),
  Csrf.middleware(),
  Secure.middleware(),
  all,
]) {
  const typed = await run(Effect.result(apply(Effect.fail(sentinel))))
  need(Result.isFailure(typed) && typed.failure === sentinel, 'Typed channel or identity changed')
  const defect = await run(Effect.exit(apply(Effect.die(sentinel))))
  need(
    Exit.isFailure(defect) && Result.getOrThrow(Exit.findDefect(defect)) === sentinel,
    'Defect channel or identity changed',
  )
}
let calls = 0
const recovered = await run(
  all(Effect.fail(sentinel)).pipe(
    Effect.catchTag('HandlerFailure', () =>
      Effect.sync(() => {
        calls++
        return HttpServerResponse.empty({ status: 503 })
      }),
    ),
  ),
)
need(recovered.status === 503 && calls === 1, 'Outer application recovery did not run')
const config = { frameOptions: 'DENY' }
const snapshot = Secure.middleware(config)
config.frameOptions = 'SAMEORIGIN'
need(
  (await run(snapshot(Effect.succeed(HttpServerResponse.empty())))).headers['x-frame-options'] === 'DENY',
  'Configuration not captured at construction',
)
console.log(
  'Five middleware and their composition preserve original typed failures and defects; caller recovery and config snapshot agreed',
)
