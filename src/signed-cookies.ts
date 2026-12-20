import { Array, Data, Effect, Option, Predicate, Result, String } from 'effect'
import type { CryptoError } from 'effect/crypto'
import { Mac } from 'effect/crypto'
import { Base64Url } from 'effect/encoding'
import type { Cookies } from 'effect/http'
import { HttpServerRequest, HttpServerResponse } from 'effect/http'

const envelopePrefix = 'v1'
const envelopePartsCount = 3
const payloadPartIndex = 1
const tagPartIndex = 2
const maxSignedValueLength = 8192
const textEncoder = new TextEncoder()

export class ConfigError extends Data.TaggedError('SignedCookiesConfigError')<{
  message: string
}> {}

export type VerifyError = Readonly<{
  reason: 'invalid-signature' | 'malformed'
}>

const assertKeyRing = (keys: Readonly<Mac.Key[]>): Readonly<Mac.Key[]> => {
  if (Array.isReadonlyArrayEmpty(keys)) {
    throw new ConfigError({ message: 'At least one MAC key is required' })
  }
  return keys
}

const payloadBytes = (name: string, encodedValue: string): Uint8Array =>
  textEncoder.encode(`${envelopePrefix}.${name}.${encodedValue}`)

/**
 * Produce a domain-separated signed cookie value bound to the cookie name.
 * @param {string} name - Cookie name bound into the MAC input.
 * @param {string} value - Plaintext cookie value.
 * @param {Mac.Key} key - Signing MAC key.
 * @returns {Effect.Effect<string, CryptoError.CryptoError, Mac.Mac>} Signed envelope string.
 */
export const sign = (
  name: string,
  value: string,
  key: Mac.Key,
): Effect.Effect<string, CryptoError.CryptoError, Mac.Mac> =>
  Effect.gen(function* () {
    const mac = yield* Mac.Mac
    const encodedValue = Base64Url.encode(textEncoder.encode(value))
    const tag = yield* mac.sign(key, payloadBytes(name, encodedValue))
    const encodedTag = Base64Url.encode(tag)
    return `${envelopePrefix}.${encodedValue}.${encodedTag}`
  })

const verifyWithKeys = (
  mac: Mac.Mac['Service'],
  keys: Readonly<Mac.Key[]>,
  input: Readonly<{ data: Uint8Array; tag: Uint8Array }>,
): Effect.Effect<boolean, CryptoError.CryptoError> =>
  Effect.reduce(
    keys,
    () => false,
    (matched, key) => (matched ? Effect.succeed(true) : mac.verify(key, input.tag, input.data)),
  )

/**
 * Verify a signed cookie value against one or more keys (supporting key rotation).
 * @param {string} name - Expected cookie name.
 * @param {string} signedValue - Raw cookie value from the request.
 * @param {ReadonlyArray<Mac.Key>} keys - Non-empty verification key ring.
 * @returns {Effect.Effect<Result.Result<string, VerifyError>, CryptoError.CryptoError, Mac.Mac>} Verified plaintext or structured failure.
 */
export const verify = (
  name: string,
  signedValue: string,
  keys: Readonly<Mac.Key[]>,
): Effect.Effect<Result.Result<string, VerifyError>, CryptoError.CryptoError, Mac.Mac> => {
  const keyRing = assertKeyRing(keys)
  return Effect.gen(function* () {
    if (String.isEmpty(signedValue) || signedValue.length > maxSignedValueLength) {
      return Result.fail<VerifyError>({ reason: 'malformed' })
    }
    const parts = String.split(signedValue, '.')
    if (parts.length !== envelopePartsCount || parts[0] !== envelopePrefix) {
      return Result.fail<VerifyError>({ reason: 'malformed' })
    }
    const encodedValue = parts[payloadPartIndex]
    const encodedTag = parts[tagPartIndex]
    if (Predicate.isNullish(encodedValue) || Predicate.isNullish(encodedTag)) {
      return Result.fail<VerifyError>({ reason: 'malformed' })
    }
    const decodedTag = Base64Url.decode(encodedTag)
    const decodedValue = Base64Url.decodeString(encodedValue)
    if (Result.isFailure(decodedTag) || Result.isFailure(decodedValue)) {
      return Result.fail<VerifyError>({ reason: 'malformed' })
    }
    const mac = yield* Mac.Mac
    const valid = yield* verifyWithKeys(mac, keyRing, {
      data: payloadBytes(name, encodedValue),
      tag: decodedTag.success,
    })
    return valid ? Result.succeed(decodedValue.success) : Result.fail<VerifyError>({ reason: 'invalid-signature' })
  })
}

/**
 * Read and verify a signed cookie from the current HTTP server request. Returns None if absent or invalid.
 * @param {string} name - Cookie name to read.
 * @param {ReadonlyArray<Mac.Key>} keys - Non-empty verification key ring.
 * @returns {Effect.Effect<Option.Option<string>, CryptoError.CryptoError, HttpServerRequest.HttpServerRequest | Mac.Mac>} Verified value when present and authentic.
 */
export const read = (
  name: string,
  keys: Readonly<Mac.Key[]>,
): Effect.Effect<Option.Option<string>, CryptoError.CryptoError, HttpServerRequest.HttpServerRequest | Mac.Mac> => {
  const keyRing = assertKeyRing(keys)
  return Effect.gen(function* () {
    const request = yield* HttpServerRequest.HttpServerRequest
    const raw = request.cookies[name]
    if (Predicate.isNullish(raw)) {
      return Option.none()
    }
    const verified = yield* verify(name, raw, keyRing)
    return Result.getSuccess(verified)
  })
}

export type CookieInput = Readonly<{
  name: string
  options?: Cookies.Cookie['options']
  value: string
}>

/**
 * Sign a value and set it as a cookie on an HTTP server response.
 * @param {HttpServerResponse.HttpServerResponse} response - Target response.
 * @param {CookieInput} cookie - Cookie name, plaintext value, and optional Effect cookie attributes.
 * @param {Mac.Key} key - Signing MAC key.
 * @returns {Effect.Effect<HttpServerResponse.HttpServerResponse, Cookies.CookiesError | CryptoError.CryptoError, Mac.Mac>} Updated response with Set-Cookie header.
 */
export const set = (
  response: HttpServerResponse.HttpServerResponse,
  cookie: CookieInput,
  key: Mac.Key,
): Effect.Effect<HttpServerResponse.HttpServerResponse, Cookies.CookiesError | CryptoError.CryptoError, Mac.Mac> =>
  Effect.flatMap(sign(cookie.name, cookie.value, key), (signed) =>
    HttpServerResponse.setCookie(response, cookie.name, signed, cookie.options),
  )
