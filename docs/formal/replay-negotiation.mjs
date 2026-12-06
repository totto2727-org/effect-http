import * as Accepts from '@totto2727/effect-http/accepts'
import { Effect, Option, Result } from 'effect'
import { HttpServerRequest } from 'effect/http'

import plan from './negotiation.json' with { type: 'json' }
import { checkPacked, Divergence } from './packed.mjs'

checkPacked()
const names = {
  mediaType: 'accept',
  language: 'accept-language',
  encoding: 'accept-encoding',
  charset: 'accept-charset',
}
const show = (result, map) => {
  if (Result.isSuccess(result)) return { ok: map(result.success) }
  if (!(result.failure instanceof Accepts.ParseError)) throw new Divergence({ actual: result.failure })
  return { error: { kind: result.failure.kind, reason: result.failure.reason } }
}
const canonical = (value) =>
  JSON.stringify(value, (_, v) => {
    if (v === null || typeof v !== 'object' || Array.isArray(v)) return v
    return Object.fromEntries(
      Object.keys(v)
        .sort()
        .map((k) => [k, v[k]]),
    )
  })
let web = 0
for (const [index, { group, case: input, expected }] of plan.vectors.entries()) {
  const { kind, header, offers } = input
  const equal = (actual, wanted, operation) => {
    if (canonical(actual) !== canonical(wanted))
      throw new Divergence({ index, group, input, operation, actual, wanted })
  }
  equal(
    show(Accepts.parse(kind, header), (a) => a),
    expected.parse,
    'parse',
  )
  equal(show(Accepts.negotiate(kind, header, offers), Option.getOrNull), expected.negotiate, 'negotiate')
  // Do not ask Fetch to transport bytes that it rejects or compare raw values it normalized away.
  if (header !== null && !/^[\t\x20-\x7e]*$(?![\s\S])/u.test(header)) continue
  const headers = new Headers(header === null ? {} : { [names[kind]]: header })
  if (headers.get(names[kind]) !== header) continue
  const request = new Request('https://accepts.example/', { method: 'POST', headers, body: 'application body' })
  equal(show(Accepts.negotiateHeaders(kind, headers, offers), Option.getOrNull), expected.negotiate, 'negotiateHeaders')
  equal(show(Accepts.negotiateRequest(kind, request, offers), Option.getOrNull), expected.negotiate, 'negotiateRequest')
  const result = await Effect.runPromise(
    Accepts.negotiateEffect(kind, offers).pipe(
      Effect.provideService(HttpServerRequest.HttpServerRequest, HttpServerRequest.fromWeb(request)),
      Effect.result,
    ),
  )
  equal(show(result, Option.getOrNull), expected.negotiate, 'negotiateEffect')
  equal(request.bodyUsed, false, 'body untouched')
  web++
}
console.log(
  `${plan.vectors.length} raw negotiation cases matched the independent Python/FSL port; ${web} also matched all three header adapters`,
)
