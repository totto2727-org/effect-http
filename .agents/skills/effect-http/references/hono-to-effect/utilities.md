# Utility and helper migration recipes

Code-first Hono utility → Effect 4 + `@totto2727/effect-http` comparisons.

## Body and byte conversion

### hono/utils/body

Not needed — use `request.text`, `request.json`, `request.arrayBuffer`, `request.urlParamsBody`, or `request.multipart` on `HttpServerRequest.HttpServerRequest`.

### hono/utils/buffer

Not needed — use `Mac.timingSafeEqual(a, b)` for constant-time comparison and `Digest.Digest` (`sha256`) for hashing.

## Encoding and crypto

### hono/utils/encode

```ts
// Hono: encodeBase64(bytes) / decodeBase64(str) / encodeBase64Url(bytes)
// Effect 4 (effect/encoding)
import { Base64, Base64Url } from 'effect/encoding'
const b64 = Base64.encode(bytes)
const b64url = Base64Url.encode(bytes)
```

### hono/utils/crypto

```ts
// Hono: sha256(data)
// Effect 4 (effect/crypto)
const digest = yield * Digest.Digest
const hash = yield * digest.sha256(bytes)
```

## Headers, status, and MIME

### hono/utils/headers

Use `Headers` from `effect/http` and `@totto2727/effect-http/accepts` / `@totto2727/effect-http/cacheControl` / `@totto2727/effect-http/conditionalRequest` for strict parsing.

### hono/utils/http-status

Use `HttpStatus` from `effect/http` or numeric literals directly.

### hono/utils/mime

Not needed for static files (`HttpStaticServer` handles MIME lookup); set explicit `contentType` on `HttpServerResponse.*` for API responses.

## URLs, mounts, and files

### hono/utils/url

Use `HttpServerRequest.toURL(request)` and `Schema.URLFromString` (standard WHATWG URL).

### hono/utils/mount

Use `HttpEffect.fromWebHandler` and `HttpRouter.prefixAll`.

### hono/utils/filepath

Not needed — `HttpStaticServer` handles safe path resolution and traversal checks.

## Concurrency and compression

### hono/utils/concurrent

Not needed — Effect `Fiber`, `Effect.all(..., { concurrency })`, and `Semaphore` replace ad-hoc concurrency helpers.

### hono/utils/compress

Not needed — use `HttpMiddleware.compression` and `HttpMiddleware.decompression`.

## IP addresses

```ts
// Hono: hono/utils/ipaddr
// Effect 4 (effect/net) + @totto2727/effect-http/ipRestriction
import { IpNetwork, NetAddress } from 'effect/net'
const net = IpNetwork.fromString('192.0.2.0/24')
const ip = NetAddress.ipFromString('192.0.2.1')
```

## Authentication and cookies

### hono/utils/basic-auth

Use [Alchemy's Better Auth integration](https://alchemy.run/better-auth/what-is-better-auth/) for application authentication.

### hono/cookie and hono/utils/cookie

Use `request.cookies`, `HttpServerResponse.setCookie`, and `@totto2727/effect-http/signedCookies` (`sign`, `verify`, `read`, `set`).

## JWT paths

Use [Alchemy's Better Auth integration](https://alchemy.run/better-auth/what-is-better-auth/) for session/token authentication, or `effect/crypto` (`Mac`, `Signature`) + `effect/encoding` (`Base64Url`) when verifying external tokens.

### hono/utils/jwt

See [JWT paths](#jwt-paths).

### hono/utils/jwt/index

See [JWT paths](#jwt-paths).

### hono/utils/jwt/jwa

Use `Mac` (`hmacSha256`/`384`/`512`) or `Signature` from `effect/crypto`.

### hono/utils/jwt/jws

Use `Mac.sign`/`verify` or `Signature.sign`/`verify` with `Base64Url` from `effect/encoding`.

### hono/utils/jwt/jwt

Decode claims with `Schema.decodeUnknownEffect` after verifying the signature with `effect/crypto`.

### hono/utils/jwt/types

Model token claims with `effect/Schema`.

### hono/utils/jwt/utf8

Use standard `TextEncoder` / `TextDecoder` or `Base64Url.decodeString`.

## Proxy

See [Middleware: Proxy](./middleware.md#proxy).

## Negotiation and rendering delegation

Use `@totto2727/effect-http/accepts` for `Accept` / `Accept-Language` / `Accept-Encoding` / `Accept-Charset` negotiation, and `effront` for HTML/Flight rendering.

## Sources and verification boundaries

Targets Effect 4.1.5 and `@totto2727/effect-http` 0.2.0 against Hono baseline `f6fbaf0299c48eea9e656e03e2ffe7ac755e8823`.
