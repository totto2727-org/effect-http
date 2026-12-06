import * as Conditional from '@totto2727/effect-http/conditionalRequest'
import * as Csrf from '@totto2727/effect-http/csrf'
import * as Secure from '@totto2727/effect-http/secureHeaders'
import { Data, Effect, Schema, Stream } from 'effect'
import { Digest } from 'effect/crypto'
import { Cookies, HttpEffect, HttpServerResponse } from 'effect/http'

import { checkPacked, Divergence } from './packed.mjs'
import plan from './raw-policies.json' with { type: 'json' }

checkPacked()
const Tags = Data.taggedEnum()
const tag = (t) => (t ? Tags[t.kind]({ value: t.value }) : undefined)
const response = ({ status, headers, body, cookie }) => {
  const options = { status, headers }
  const r =
    body === null
      ? HttpServerResponse.empty(options)
      : Array.isArray(body)
        ? HttpServerResponse.uint8Array(new Uint8Array(body), options)
        : body === 'Raw'
          ? HttpServerResponse.raw('fixture', options)
          : body === 'FormData'
            ? HttpServerResponse.formData(new FormData(), options)
            : HttpServerResponse.stream(Stream.make(new Uint8Array([1])), options)
  return cookie ? HttpServerResponse.setCookieUnsafe(r, 'fixture', '1') : r
}
const ops = {
  tag(raw) {
    const x = Conditional.parseEtag(raw)
    return x ? { kind: x._tag, value: x.value } : null
  },
  compare([a, b, strong]) {
    return Conditional.matches(tag(a), tag(b), strong)
  },
  evaluate({ r, tag: t, modified, exists }) {
    return Conditional.evaluate({
      ...r,
      etag: tag(t),
      lastModified: modified === null ? undefined : new Date(modified),
      exists,
    })
  },
  apply({ r, response: input, validators: v }) {
    const lm = v.lastModified
    const out = Conditional.apply(response(input), r, {
      etag: tag(v.etag),
      exists: v.exists,
      lastModified: lm ? new Date(lm.valid ? lm.ms : NaN) : undefined,
    })
    return {
      status: out.status,
      headers: { ...out.headers },
      cookie: !Cookies.isEmpty(out.cookies),
      body: out.body._tag === 'Empty' ? null : [...out.body.body],
    }
  },
  async final({ r, response: input, limit }) {
    const hashed = []
    const effect = Conditional.middleware({ maxBodyBytes: limit })(Effect.succeed(response(input))).pipe(
      Effect.updateService(Digest.Digest, (actual) => ({
        ...actual,
        digestHex(alg, data) {
          hashed.push([...data])
          return actual.digestHex(alg, data)
        },
      })),
      Effect.provide(Digest.layerWebCrypto),
    )
    const out = await HttpEffect.toWebHandler(effect)(new Request('https://conditional.example/', r))
    const observed = { status: out.status, tag: out.headers.get('etag'), hashed }
    await out.body?.cancel()
    return observed
  },
  csrf({ r, config }) {
    return Csrf.decide(r, config)
  },
  async csrfRoute({ r, vary }) {
    let calls = 0
    const effect = Csrf.middleware()(
      Effect.sync(() => {
        calls++
        return HttpServerResponse.empty({ status: 204, headers: vary === null ? {} : { vary } })
      }),
    )
    const out = await HttpEffect.toWebHandler(effect)(
      new Request(r.url, { method: r.method, headers: { origin: r.origin } }),
    )
    return { status: out.status, calls, vary: out.headers.get('vary'), control: out.headers.get('cache-control') }
  },
  csp(input) {
    return Secure.serializeContentSecurityPolicy(input)
  },
  async security({ config, headers }) {
    const raw = Secure.headers(config)
    if (!Object.isFrozen(raw)) throw new Divergence({ message: 'Policy must be immutable' })
    const out = await Effect.runPromise(
      Secure.middleware(config)(Effect.succeed(HttpServerResponse.empty({ headers }))),
    )
    return { raw, applied: { ...out.headers } }
  },
}
const canonical = (value) =>
  JSON.stringify(value, (_, o) =>
    o && typeof o === 'object' && !Array.isArray(o)
      ? Object.fromEntries(Object.entries(o).sort(([a], [b]) => a.localeCompare(b)))
      : o,
  )
for (const [index, { op, args, want }] of plan.entries()) {
  let observed
  try {
    observed = { value: await ops[op](args) }
  } catch (cause) {
    if (cause instanceof Csrf.ConfigError)
      observed = { configError: cause.message, cause: cause.cause instanceof Schema.SchemaError }
    else if (cause instanceof Secure.ConfigError || cause instanceof Conditional.ConfigError)
      observed = { configError: cause.message }
    else throw cause
  }
  if (canonical(observed) !== canonical(want)) throw new Divergence({ index, op, args, observed, want })
}
console.log(`${plan.length} raw validator, origin and response-security operations matched the Python/FSL port`)
