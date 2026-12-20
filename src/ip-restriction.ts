import { Array, Data, Effect, Option, pipe, Result } from 'effect'
import { HttpMiddleware, HttpServerRequest, HttpServerResponse } from 'effect/http'
import { IpNetwork, NetAddress } from 'effect/net'

const forbiddenStatus = 403

export type AddressSource = 'peer' | 'remote'

export interface Config {
  /** CIDR ranges or single IP addresses to allow. When omitted or empty, non-denied addresses are allowed only if `allowEmptyAllowList` is true. */
  // oxlint-disable-next-line rules/no-readonly -- Exported interfaces preserve declaration merging and immutable inputs.
  readonly allowList?: Readonly<string[]>
  /** When true and `allowList` is empty, any valid address not in `denyList` is allowed. Defaults to false (fail-closed). */
  // oxlint-disable-next-line rules/no-readonly -- Exported interfaces preserve declaration merging and immutable inputs.
  readonly allowEmptyAllowList?: boolean
  /** CIDR ranges or single IP addresses to deny. Evaluated before `allowList`. */
  // oxlint-disable-next-line rules/no-readonly -- Exported interfaces preserve declaration merging and immutable inputs.
  readonly denyList?: Readonly<string[]>
  /** Which request address to inspect (`remote` uses trusted-proxy normalized address; `peer` uses direct transport peer). Defaults to `remote`. */
  // oxlint-disable-next-line rules/no-readonly -- Exported interfaces preserve declaration merging and immutable inputs.
  readonly source?: AddressSource
}

export type Decision =
  | Readonly<{ allowed: true }>
  | Readonly<{ allowed: false; reason: 'denied' | 'invalid-address' | 'missing-address' | 'not-allowed' }>

export type Policy = Readonly<{
  allowEmptyAllowList: boolean
  allowList: Readonly<IpNetwork.IpNetwork[]>
  denyList: Readonly<IpNetwork.IpNetwork[]>
  source: AddressSource
}>

export class ConfigError extends Data.TaggedError('IpRestrictionConfigError')<{
  cause: NetAddress.NetAddressError
  message: string
}> {}

const parseRule = (input: string): IpNetwork.IpNetwork => {
  const network = IpNetwork.fromString(input)
  if (Result.isSuccess(network)) {
    return network.success
  }
  const address = NetAddress.ipFromString(input)
  if (Result.isSuccess(address)) {
    const canonical = NetAddress.toCanonical(address.success)
    const width = NetAddress.width(canonical)
    return Result.getOrThrowWith(
      IpNetwork.fromAddress(canonical, width),
      (cause) => new ConfigError({ cause, message: `Invalid IP rule: ${input}` }),
    )
  }
  throw new ConfigError({ cause: network.failure, message: `Invalid IP or CIDR rule: ${input}` })
}

/**
 * Compile and validate IP/CIDR allow and deny lists at startup. Throws ConfigError on invalid rules.
 * @param {Config} config - Allow/deny CIDR rules and address source.
 * @returns {Policy} Compiled immutable policy.
 */
export const compile = (config?: Config): Policy => ({
  allowEmptyAllowList: config?.allowEmptyAllowList ?? false,
  allowList: pipe(config?.allowList ?? [], Array.map(parseRule)),
  denyList: pipe(config?.denyList ?? [], Array.map(parseRule)),
  source: config?.source ?? 'remote',
})

const matchesAny = (networks: Readonly<IpNetwork.IpNetwork[]>, address: NetAddress.IpAddress): boolean =>
  Array.some(networks, (network) => IpNetwork.contains(network, address))

/**
 * Pure IP restriction decision. Denies missing or malformed addresses and evaluates deny rules before allow rules.
 * @param {Policy} policy - Compiled IP restriction policy.
 * @param {Option.Option<string>} address - Optional client IP address string.
 * @returns {Decision} Allowed or denied with a machine-readable reason.
 */
export const decide = (policy: Policy, address: Option.Option<string>): Decision => {
  if (Option.isNone(address)) {
    return { allowed: false, reason: 'missing-address' }
  }
  const parsed = NetAddress.ipFromString(address.value)
  if (Result.isFailure(parsed)) {
    return { allowed: false, reason: 'invalid-address' }
  }
  const canonical = NetAddress.toCanonical(parsed.success)
  if (matchesAny(policy.denyList, canonical)) {
    return { allowed: false, reason: 'denied' }
  }
  if (Array.isReadonlyArrayEmpty(policy.allowList)) {
    return policy.allowEmptyAllowList ? { allowed: true } : { allowed: false, reason: 'not-allowed' }
  }
  return matchesAny(policy.allowList, canonical) ? { allowed: true } : { allowed: false, reason: 'not-allowed' }
}

/**
 * Enforce an IP allow/deny policy before running the downstream HTTP handler.
 * @param {Config} config - Allow/deny CIDR rules and address source.
 * @returns {HttpMiddleware.HttpMiddleware} Middleware returning 403 when denied.
 */
export const middleware = (
  config?: Config,
): (<E, R>(
  app: Effect.Effect<HttpServerResponse.HttpServerResponse, E, R>,
) => Effect.Effect<HttpServerResponse.HttpServerResponse, E, R | HttpServerRequest.HttpServerRequest>) => {
  const policy = compile(config)
  return HttpMiddleware.make(<E, R>(app: Effect.Effect<HttpServerResponse.HttpServerResponse, E, R>) =>
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest
      const sourceAddress = policy.source === 'peer' ? request.peerAddress : request.remoteAddress
      const decision = decide(policy, sourceAddress)
      if (!decision.allowed) {
        return HttpServerResponse.empty({ status: forbiddenStatus })
      }
      return yield* app
    }),
  )
}
