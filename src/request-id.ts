import { Context, Data, Effect, Option, Predicate, String } from 'effect'
import { SecureRandom } from 'effect/crypto'
import { HttpEffect, HttpMiddleware, HttpServerRequest, HttpServerResponse } from 'effect/http'

const defaultHeaderName = 'x-request-id'
const defaultMaxLength = 255
const minimumMaxLength = 1
const headerNamePattern = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/u
const requestIdPattern = /^[A-Za-z0-9._-]+$/u

export class ConfigError extends Data.TaggedError('RequestIdConfigError')<{
  message: string
}> {}

export const RequestId = Context.Service<string>('@totto2727/effect-http/RequestId')

export interface Config {
  /** Whether to accept a validated incoming request header instead of always generating a new ID. Defaults to false. */
  // oxlint-disable-next-line rules/no-readonly -- Exported interfaces preserve declaration merging and immutable inputs.
  readonly acceptIncoming?: boolean
  /** Response (and optional incoming) header name. Defaults to `x-request-id`. */
  // oxlint-disable-next-line rules/no-readonly -- Exported interfaces preserve declaration merging and immutable inputs.
  readonly headerName?: string
  /** Maximum accepted incoming request ID length. Defaults to 255. */
  // oxlint-disable-next-line rules/no-readonly -- Exported interfaces preserve declaration merging and immutable inputs.
  readonly maxLength?: number
}

const validateHeaderName = (headerName: string): string => {
  const normalized = String.toLowerCase(headerName)
  if (!headerNamePattern.test(normalized)) {
    throw new ConfigError({ message: `Invalid request ID header name: ${headerName}` })
  }
  return normalized
}

const validateMaxLength = (maxLength: number): number => {
  if (!Number.isInteger(maxLength) || maxLength < minimumMaxLength) {
    throw new ConfigError({ message: `Invalid request ID maxLength: ${maxLength}` })
  }
  return maxLength
}

/**
 * Validate a candidate incoming request ID against length and character bounds.
 * @param {string | undefined} value - Raw header value.
 * @param {number} maxLength - Maximum allowed code-unit length.
 * @returns {Option.Option<string>} Some(value) if valid, otherwise None.
 */
export const parseIncoming = (value: string | undefined, maxLength = defaultMaxLength): Option.Option<string> => {
  const limit = validateMaxLength(maxLength)
  if (Predicate.isNullish(value)) {
    return Option.none()
  }
  const trimmed = String.trim(value)
  if (String.isEmpty(trimmed) || trimmed.length > limit || !requestIdPattern.test(trimmed)) {
    return Option.none()
  }
  return Option.some(trimmed)
}

/**
 * Assign a per-request ID, provide it as `RequestId`, annotate logs, and attach it to the final response header.
 * @param {Config} config - Header name, incoming trust flag, and maximum incoming length.
 * @returns {HttpMiddleware.HttpMiddleware} Middleware requiring `HttpServerRequest` and `SecureRandom`.
 */
export const middleware = (
  config?: Config,
): (<E, R>(
  app: Effect.Effect<HttpServerResponse.HttpServerResponse, E, R>,
) => Effect.Effect<
  HttpServerResponse.HttpServerResponse,
  E,
  Exclude<R, string> | HttpServerRequest.HttpServerRequest | SecureRandom.SecureRandom
>) => {
  const headerName = validateHeaderName(config?.headerName ?? defaultHeaderName)
  const acceptIncoming = config?.acceptIncoming ?? false
  const maxLength = validateMaxLength(config?.maxLength ?? defaultMaxLength)

  return HttpMiddleware.make(<E, R>(app: Effect.Effect<HttpServerResponse.HttpServerResponse, E, R>) =>
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest
      const incoming = acceptIncoming ? parseIncoming(request.headers[headerName], maxLength) : Option.none()
      const id = Option.isSome(incoming)
        ? incoming.value
        : yield* Effect.flatMap(SecureRandom.SecureRandom, (random) => random.uuidV4())

      yield* HttpEffect.appendPreResponseHandler((_req, response) =>
        Effect.succeed(HttpServerResponse.setHeader(response, headerName, id)),
      )

      return yield* app.pipe(
        // oxlint-disable-next-line rules/no-effect-provide -- Request-local middleware provides the per-request RequestId service to downstream handlers.
        Effect.provideService(RequestId, id),
        Effect.annotateLogs({ requestId: id }),
      )
    }),
  )
}
