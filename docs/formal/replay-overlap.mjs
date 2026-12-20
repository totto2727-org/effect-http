import * as ResponseCache from '@totto2727/effect-http/responseCache'
import { Data, Deferred, Effect } from 'effect'
import { HttpRouter, HttpServerResponse } from 'effect/http'
import { TestClock } from 'effect/testing'

import plan from './overlap.json' with { type: 'json' }
import { checkPacked, Divergence, reachablePrefixes } from './packed.mjs'

checkPacked()
class OriginFailure extends Data.TaggedError('OriginFailure') {}
const same = (actual, expected) => {
  if (!Object.is(actual, expected)) throw new Divergence({ actual, expected })
}
same(plan.spec, 'CacheOverlap')
same(plan.result, 'conformance')
const prefixes = reachablePrefixes(plan, 9)
const enabled = plan.vectors.filter(({ outcome }) => outcome.kind === 'ok')
let requests = 0
const url = 'https://concurrent.example/resource'
const bodies = { Left: 'LeftBody', Right: 'RightBody' }

const deadline = async (promise, phase) => {
  let timeout
  try {
    return await Promise.race([
      promise,
      new Promise((_, reject) => {
        timeout = setTimeout(() => reject(new Divergence({ message: `Stalled at ${phase}` })), 5000)
      }),
    ])
  } finally {
    clearTimeout(timeout)
  }
}

const replay = async (vector, context) => {
  const cache = await Effect.runPromise(
    ResponseCache.make({ capacity: 1, ttlMilliseconds: 60000, maxBodyBytes: 64, vary: [], publicRoute: true }),
  )
  let next
  let origins = 0
  const pending = new Map()
  const origin = Effect.gen(function* () {
    origins++
    const ticket = next
    if (ticket === undefined) return HttpServerResponse.text('Empty', { headers: { 'cache-control': 'no-store' } })
    ticket.entered.resolve('entered')
    const completion = yield* Deferred.await(ticket.release)
    if (completion === 'OriginFailure') return yield* Effect.fail(new OriginFailure())
    return HttpServerResponse.text(bodies[ticket.actor], {
      headers: { 'cache-control': completion === 'PublicResponse' ? 'public' : 'private' },
    })
  })
  const app = cache
    .middleware(origin)
    .pipe(Effect.catchTag('OriginFailure', () => Effect.succeed(HttpServerResponse.empty({ status: 503 }))))
  const { handler, dispose } = HttpRouter.toWebHandler(HttpRouter.addAll([HttpRouter.route('GET', '/resource', app)]), {
    disableLogger: true,
  })
  const get = () => {
    requests++
    return handler(new Request(url), context)
  }
  try {
    for (const { action } of [...prefixes.get(vector.state), vector]) {
      const { actor, completion } = action.params
      if (action.name === 'invalidate') {
        await Effect.runPromise(cache.invalidateAll)
        continue
      }
      if (action.name === 'begin') {
        const before = origins
        const ticket = { actor, entered: Promise.withResolvers(), release: await Effect.runPromise(Deferred.make()) }
        next = ticket
        const response = get()
        pending.set(actor, { ticket, response })
        same(
          await deadline(
            Promise.race([ticket.entered.promise, response.then(() => 'completed without entering')]),
            'start origin',
          ),
          'entered',
        )
        same(origins, before + 1)
        next = undefined
      } else {
        same(action.name, 'finish')
        const { ticket, response } = pending.get(actor)
        await Effect.runPromise(Deferred.succeed(ticket.release, completion))
        const result = await deadline(response, 'release origin')
        same(result.status, completion === 'OriginFailure' ? 503 : 200)
        same(await result.text(), completion === 'OriginFailure' ? '' : bodies[actor])
        same(result.headers.get('age'), null)
        same(
          result.headers.get('cache-control'),
          { OriginFailure: null, PrivateResponse: 'private', PublicResponse: 'public' }[completion],
        )
        pending.delete(actor)
      }
    }
    const before = origins
    const probe = await deadline(get(), 'probe current key')
    const expected = vector.outcome.state.entry
    same(await probe.text(), expected)
    same(origins - before, expected === 'Empty' ? 1 : 0)
    same(probe.headers.get('age'), expected === 'Empty' ? null : '0')
  } catch (cause) {
    throw new Divergence({ vector, cause })
  } finally {
    for (const { ticket } of pending.values())
      await Effect.runPromise(Deferred.succeed(ticket.release, 'PrivateResponse'))
    await deadline(Promise.allSettled([...pending.values()].map(({ response }) => response)), 'drain pending requests')
    await dispose()
  }
}
await Effect.runPromise(
  Effect.gen(function* () {
    const context = yield* Effect.context()
    for (const vector of enabled) yield* Effect.promise(() => replay(vector, context))
  }).pipe(Effect.provide(TestClock.layer())),
)
console.log(
  `${plan.states.length} overlap states, ${enabled.length} enabled transitions, ${plan.vectors.length - enabled.length} excluded schedules, ${requests} Web requests agreed`,
)
