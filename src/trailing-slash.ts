import { Array, Data, Effect, Option, String } from 'effect'
import { HttpMiddleware, HttpServerRequest, HttpServerResponse } from 'effect/http'

const movedPermanentlyStatus = 301
const foundStatus = 302
const temporaryRedirectStatus = 307
const permanentRedirectStatus = 308
const notFoundIndex = -1
const sliceStart = 0
const defaultMethods = ['GET', 'HEAD'] as const
const allowedStatuses = [movedPermanentlyStatus, foundStatus, temporaryRedirectStatus, permanentRedirectStatus] as const

export type Mode = 'append' | 'trim'
export type RedirectStatus = (typeof allowedStatuses)[number]

export interface Config {
  /** HTTP methods eligible for canonical redirect. Defaults to `['GET', 'HEAD']`. */
  // oxlint-disable-next-line rules/no-readonly -- Exported interfaces preserve declaration merging and immutable inputs.
  readonly methods?: Readonly<string[]>
  /** Whether to trim or append trailing slashes on non-root paths. Defaults to `'trim'`. */
  // oxlint-disable-next-line rules/no-readonly -- Exported interfaces preserve declaration merging and immutable inputs.
  readonly mode?: Mode
  /** Redirect status code. Defaults to 308. */
  // oxlint-disable-next-line rules/no-readonly -- Exported interfaces preserve declaration merging and immutable inputs.
  readonly status?: RedirectStatus
}

export class ConfigError extends Data.TaggedError('TrailingSlashConfigError')<{
  message: string
}> {}

const splitTarget = (target: string): Readonly<{ pathname: string; query: string }> => {
  const queryIndex = target.indexOf('?')
  if (queryIndex === notFoundIndex) {
    return { pathname: target, query: '' }
  }
  return {
    pathname: target.slice(sliceStart, queryIndex),
    query: target.slice(queryIndex),
  }
}

/**
 * Compute a safe local redirect target for a request path, preserving any query string and excluding `/`.
 * @param {string} target - Request target path (and optional query string).
 * @param {Mode} mode - Whether to `'trim'` or `'append'` a trailing slash.
 * @returns {Option.Option<string>} Relative local redirect location, or None when already canonical or unsafe.
 */
export const resolveLocation = (target: string, mode: Mode = 'trim'): Option.Option<string> => {
  if (!target.startsWith('/') || target.startsWith('//')) {
    return Option.none()
  }
  const { pathname, query } = splitTarget(target)
  if (pathname === '/') {
    return Option.none()
  }
  if (mode === 'trim') {
    if (!pathname.endsWith('/')) {
      return Option.none()
    }
    const trimmed = pathname.replace(/\/+$/u, '')
    if (String.isEmpty(trimmed) || trimmed.startsWith('//')) {
      return Option.none()
    }
    return Option.some(`${trimmed}${query}`)
  }
  if (pathname.endsWith('/')) {
    return Option.none()
  }
  return Option.some(`${pathname}/${query}`)
}

/**
 * Redirect non-canonical trailing slashes on matching methods before running the downstream handler.
 * @param {Config} config - Trailing slash mode, redirect status, and eligible methods.
 * @returns {HttpMiddleware.HttpMiddleware} Middleware emitting a local redirect when needed.
 */
export const middleware = (
  config?: Config,
): (<E, R>(
  app: Effect.Effect<HttpServerResponse.HttpServerResponse, E, R>,
) => Effect.Effect<HttpServerResponse.HttpServerResponse, E, R | HttpServerRequest.HttpServerRequest>) => {
  const mode = config?.mode ?? 'trim'
  const status = config?.status ?? permanentRedirectStatus
  if (!Array.contains(allowedStatuses, status)) {
    throw new ConfigError({ message: `Invalid redirect status: ${status}` })
  }
  const methods = Array.map(config?.methods ?? defaultMethods, String.toUpperCase)

  return HttpMiddleware.make(<E, R>(app: Effect.Effect<HttpServerResponse.HttpServerResponse, E, R>) =>
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest
      if (!Array.contains(methods, String.toUpperCase(request.method))) {
        return yield* app
      }
      const location = resolveLocation(request.url, mode)
      if (Option.isSome(location)) {
        return HttpServerResponse.redirect(location.value, { status })
      }
      return yield* app
    }),
  )
}
