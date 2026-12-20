# Implementation proposals

Status of Hono middleware coverage in `@totto2727/effect-http` 0.2.0:

| Area            | Hono paths                             | Status in `@totto2727/effect-http`                             |
| --------------- | -------------------------------------- | -------------------------------------------------------------- |
| `IpRestriction` | `hono/ip-restriction`, `hono/conninfo` | Shipped (`@totto2727/effect-http/ipRestriction`)               |
| `RequestId`     | `hono/request-id`                      | Shipped (`@totto2727/effect-http/requestId`)                   |
| `SignedCookies` | `hono/cookie`, `hono/utils/cookie`     | Shipped (`@totto2727/effect-http/signedCookies`)               |
| `ServerTiming`  | `hono/timing`                          | Shipped (`@totto2727/effect-http/serverTiming`)                |
| `TrailingSlash` | `hono/trailing-slash`                  | Shipped (`@totto2727/effect-http/trailingSlash`)               |
| `HttpTimeout`   | `hono/timeout`                         | Built into Effect (`Effect.timeoutOrElse`)                     |
| `BodyGate`      | `hono/body-limit`                      | Built into Effect (`MaxBodySize` + `decompression`)            |
| `Proxy`         | `hono/proxy`                           | Built into Effect (`HttpClient` + request/response converters) |
| `Language`      | `hono/language`                        | Shipped (`@totto2727/effect-http/accepts`)                     |

## Do not add duplicate middleware

Keep `compress`, `cors`, `logger`, `context-storage`, `combine`, `mount`, `powered-by`, `pretty-json`, and `timeout` on built-in Effect primitives; keep authentication on Better Auth; keep rendering/static/Flight on `effront`.
