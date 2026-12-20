import * as Accepts from '@totto2727/effect-http/accepts'
import * as CacheControl from '@totto2727/effect-http/cacheControl'
import * as Conditional from '@totto2727/effect-http/conditionalRequest'
import * as Csrf from '@totto2727/effect-http/csrf'
import * as Secure from '@totto2727/effect-http/secureHeaders'
import { Data, Option, Result } from 'effect'

import { checkPacked, Divergence } from './packed.mjs'
import plan from './policies.json' with { type: 'json' }

checkPacked()
const Tags = Data.taggedEnum()
const same = (actual, expected) => {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) throw new Divergence({ actual, expected })
}

const offers = {
  Media: ['mediaType', 'Text/Plain', 'image/png', '*/*'],
  Language: ['language', 'EN', 'ja', '*'],
  Encoding: ['encoding', 'GZip', 'identity', '*'],
  Charset: ['charset', 'UTF-8', 'utf-16', '*'],
}
const flags = { Neither: [], Shared: ['public'], Private: ['private'], Both: ['public', 'private'] }
const ages = { NoAge: [], QuotedAge: ['max-age="00060"'], NegativeAge: ['max-age=-1'] }
const controlErrors = {
  BadControl: 'Malformed directive',
  EmptyControl: 'Empty Cache-Control',
  Conflict: 'Conflicting visibility',
}
const controls = {
  OnlyAge: 'max-age=60',
  PublicOnly: 'public',
  PrivateOnly: 'private',
  PublicAge: 'public, max-age=60',
  PrivateAge: 'private, max-age=60',
}
const lists = {
  AbsentList: undefined,
  StrongEqual: '"a,b"',
  WeakEqual: 'W/"a,b"',
  Different: '"other"',
  BadList: '"a,b",',
  Star: '*',
}
const dates = {
  NoDate: undefined,
  Earlier: 'Tue, 31 Dec 2019 23:59:59 GMT',
  Equal: 'Wed, 01 Jan 2020 00:00:00 GMT',
  Later: 'Wed, 01 Jan 2020 00:00:01 GMT',
  BadDate: 'Thu, 01 Jan 2020 00:00:00 GMT',
}
const origins = {
  NoOrigin: undefined,
  Same: 'HTTPS://APP.EXAMPLE:443/',
  Listed: 'https://account.example',
  Stranger: 'https://external.example',
  BadOrigin: 'null',
}
const sites = {
  NoSite: undefined,
  SameOrigin: 'same-origin',
  SameSite: 'same-site',
  CrossSite: 'cross-site',
  BadSite: 'none',
}
const denials = {
  InvalidTarget: 'invalid-target',
  InvalidOrigin: 'invalid-origin',
  UntrustedOrigin: 'untrusted-origin',
  Contradiction: 'contradictory-metadata',
  MissingProof: 'missing-proof',
}
const agesHsts = { Short: 31535999, Year: 31536000, InvalidAge: -1 }
const cspNames = { Sources: 'script-src', Sandbox: 'sandbox', Valueless: 'upgrade-insecure-requests' }
const tokenLists = {
  Empty: [],
  Source: ["'self'"],
  NoneOnly: ["'none'"],
  MixedNone: ["'none'", '*'],
  BadToken: ['a,b'],
}
const policyResult = (run) => {
  try {
    return { value: run() }
  } catch (cause) {
    if (!(cause instanceof Secure.ConfigError)) throw cause
    return { error: cause.message }
  }
}
const checks = {
  negotiate({ kind, wire }, answer) {
    const [name, a, b, wildcard] = offers[kind]
    const raw = {
      Missing: undefined,
      Blank: '',
      Wildcard: wildcard,
      Refused: `${wildcard};q=0`,
      SpecificLow: `${wildcard},${a};q=0.1`,
      Duplicate: `${a};q=1,${a};q=0`,
      Broken: `${a};q=bad`,
    }[wire]
    const result = Accepts.negotiate(name, raw, [a, b])
    if (answer === 'ParseFailure') {
      same(
        Result.isFailure(result) &&
          result.failure instanceof Accepts.ParseError && [result.failure.kind, result.failure.reason],
        [name, 'Invalid quality'],
      )
    } else {
      same(Result.isSuccess(result), true)
      same(Option.getOrNull(result.success), { FirstOffer: a, SecondOffer: b, NoOffer: null }[answer])
    }
  },
  control({ visibility, age }, answer) {
    const result = CacheControl.parse([...flags[visibility], ...ages[age]].join(', '))
    if (Object.hasOwn(controlErrors, answer))
      same(
        Result.isFailure(result) && result.failure instanceof CacheControl.ParseError && result.failure.reason,
        controlErrors[answer],
      )
    else {
      same(Result.isSuccess(result), true)
      same(CacheControl.format(result.success), controls[answer])
    }
  },
  preconditions({ retrieval, present, ifMatch, unmodified, ifNone, modified }, answer) {
    same(
      Conditional.evaluate({
        method: retrieval ? 'GET' : 'PUT',
        exists: present,
        etag: Tags.Strong({ value: 'a,b' }),
        lastModified: new Date('2020-01-01T00:00:00.999Z'),
        headers: {
          'if-match': lists[ifMatch],
          'if-unmodified-since': dates[unmodified],
          'if-none-match': lists[ifNone],
          'if-modified-since': dates[modified],
        },
      }),
      answer,
    )
  },
  originProof({ target, origin, site }, answer) {
    const actual = Csrf.decide(
      {
        method: target === 'SafeMethod' ? 'HeAd' : 'PATCH',
        url: target === 'ValidTarget' ? 'https://app.example/actions' : 'not-absolute',
        origin: origins[origin],
        secFetchSite: sites[site],
      },
      { allowedOrigins: [origins.Listed] },
    )
    same(actual.allowed, answer === 'Allow')
    same(actual.reason, denials[answer])
  },
  hsts({ age, subdomains, preload }, answer) {
    const maxAge = agesHsts[age]
    const actual = policyResult(
      () => Secure.headers({ hsts: { maxAge, includeSubDomains: subdomains, preload } })['strict-transport-security'],
    )
    const errors = {
      HstsInvalid: 'Invalid HSTS configuration',
      HstsPreload: 'HSTS preload requires subdomains and at least one year',
    }
    same(
      actual,
      answer === 'HstsAccepted'
        ? { value: `max-age=${maxAge}${subdomains ? '; includeSubDomains' : ''}${preload ? '; preload' : ''}` }
        : { error: errors[answer] },
    )
  },
  csp({ directive, tokens }, answer) {
    const name = cspNames[directive]
    const values = tokenLists[tokens]
    const actual = policyResult(() => Secure.serializeContentSecurityPolicy({ [name]: values }))
    const errors = {
      NeedEmpty: `${name} does not accept values`,
      NeedSources: `${name} requires a source expression`,
      TokenInvalid: `Invalid CSP value for ${name}`,
      NoneMixed: "'none' must be the only source expression",
    }
    same(actual, answer === 'CspAccepted' ? { value: [name, ...values].join(' ') } : { error: errors[answer] })
  },
}
same(plan.spec, 'PolicyDecisions')
same(plan.result, 'conformance')
same(plan.states.length, 1)
for (const { state, action, outcome } of plan.vectors) {
  try {
    same(state, plan.states[0].id)
    same(outcome.kind, 'ok')
    checks[action.name](action.params, outcome.state.answer)
  } catch (cause) {
    throw new Divergence({ action, outcome, cause })
  }
}
for (const [name, count] of Object.entries({
  negotiate: 4 * 7,
  control: 4 * 3,
  preconditions: 2 * 2 * 6 * 5 * 6 * 5,
  originProof: 3 * 5 * 5,
  hsts: 3 * 2 * 2,
  csp: 3 * 5,
})) {
  const vectors = plan.vectors.filter(({ action }) => action.name === name)
  same(new Set(vectors.map(({ action }) => JSON.stringify(action.params))).size, count)
}
console.log(`${plan.vectors.length} FSL decision vectors agreed`)
