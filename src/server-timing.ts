import { Array, Clock, Context, Data, Effect, Option, Predicate, pipe, Ref, String } from 'effect'
import { HttpEffect, HttpMiddleware, HttpServerResponse } from 'effect/http'
import type { HttpServerRequest } from 'effect/http'

const tokenPattern = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/u
const minPrintableAscii = 32
const deleteCharCode = 127
const zeroDuration = 0
const precisionFactor = 10

export class ConfigError extends Data.TaggedError('ServerTimingConfigError')<{
  message: string
}> {}

export type Metric = Readonly<{
  description?: string | undefined
  duration?: number | undefined
  name: string
}>

export interface Service {
  // oxlint-disable-next-line rules/no-readonly -- Exported interfaces preserve declaration merging and immutable inputs.
  readonly record: (metric: Metric) => Effect.Effect<void>
}

export const ServerTiming = Context.Service<Service>('@totto2727/effect-http/ServerTiming')

const hasControlChar = (value: string): boolean =>
  Array.some(Array.fromIterable(value), (char) => {
    const code = char.codePointAt(zeroDuration) ?? zeroDuration
    return code < minPrintableAscii || code === deleteCharCode
  })

const escapeDescription = (description: string): string => {
  if (hasControlChar(description)) {
    throw new ConfigError({ message: 'Server-Timing description must not contain control characters' })
  }
  const escaped = description.replaceAll('\\', globalThis.String.raw`\\`).replaceAll('"', globalThis.String.raw`\"`)
  return `"${escaped}"`
}

const formatMetric = (metric: Metric): string => {
  if (!tokenPattern.test(metric.name)) {
    throw new ConfigError({ message: `Invalid Server-Timing metric name: ${metric.name}` })
  }
  const parts: string[] = [metric.name]
  if (Predicate.isNotNullish(metric.duration)) {
    if (!Number.isFinite(metric.duration) || metric.duration < zeroDuration) {
      throw new ConfigError({ message: `Invalid Server-Timing duration: ${metric.duration}` })
    }
    const rounded = Math.round(metric.duration * precisionFactor) / precisionFactor
    parts.push(`dur=${rounded}`)
  }
  if (Predicate.isNotNullish(metric.description)) {
    parts.push(`desc=${escapeDescription(metric.description)}`)
  }
  return Array.join(parts, ';')
}

/**
 * Serialize Server-Timing metrics into a valid header value. Throws ConfigError on invalid names, durations, or control characters.
 * @param {ReadonlyArray<Metric>} metrics - Metrics to serialize.
 * @returns {string} Comma-separated Server-Timing header value.
 */
export const format = (metrics: Readonly<Metric[]>): string => pipe(metrics, Array.map(formatMetric), Array.join(', '))

/**
 * Measure an effect using Clock and record the elapsed milliseconds into the current ServerTiming service when present.
 * @param {string} name - Valid RFC token metric name.
 * @param {Effect.Effect<A, E, R>} effect - Effect to measure.
 * @param {string} description - Optional human-readable description.
 * @returns {Effect.Effect<A, E, R>} Effect returning the original result while recording timing.
 */
export const measure = <A, E, R>(
  name: string,
  effect: Effect.Effect<A, E, R>,
  description?: string,
): Effect.Effect<A, E, R> =>
  Effect.gen(function* () {
    const start = yield* Clock.currentTimeMillis
    const service = yield* Effect.serviceOption(ServerTiming)
    return yield* Effect.ensuring(
      effect,
      Effect.gen(function* () {
        if (Option.isNone(service)) {
          return
        }
        const end = yield* Clock.currentTimeMillis
        yield* service.value.record({ description, duration: Math.max(zeroDuration, end - start), name })
      }),
    )
  })

/**
 * Provide a request-local `ServerTiming` collector and append the `Server-Timing` header to the final response.
 * @returns {HttpMiddleware.HttpMiddleware} Middleware providing `ServerTiming`.
 */
export const middleware = (): (<E, R>(
  app: Effect.Effect<HttpServerResponse.HttpServerResponse, E, R>,
) => Effect.Effect<
  HttpServerResponse.HttpServerResponse,
  E,
  Exclude<R, Service> | HttpServerRequest.HttpServerRequest
>) =>
  HttpMiddleware.make(<E, R>(app: Effect.Effect<HttpServerResponse.HttpServerResponse, E, R>) =>
    Effect.gen(function* () {
      const metrics = yield* Ref.make<Readonly<Metric[]>>([])
      const service: Service = {
        record: (metric) => Ref.update(metrics, Array.append(metric)),
      }

      yield* HttpEffect.appendPreResponseHandler((_req, response) =>
        Effect.map(Ref.get(metrics), (recorded) => {
          if (Array.isReadonlyArrayEmpty(recorded)) {
            return response
          }
          const header = format(recorded)
          const existing = response.headers['server-timing']
          const combined =
            Predicate.isNotNullish(existing) && String.isNonEmpty(existing) ? `${existing}, ${header}` : header
          return HttpServerResponse.setHeader(response, 'server-timing', combined)
        }),
      )

      // oxlint-disable-next-line rules/no-effect-provide -- Request-local middleware provides the per-request ServerTiming service to downstream handlers.
      return yield* Effect.provideService(app, ServerTiming, service)
    }),
  )
