# Non-functional requirements

These limits apply to the policy code in this package. They do not limit the size of an HTTP connection, an entire request, or a response sent to the client.

## Fixed parser limits

The following limits are enforced by schemas in each module. String lengths count JavaScript code units, not the total bytes of an HTTP message.

| Module               | Limit                                                                                                                                                                                   | Behavior when exceeded                                                                                                                                        |
| -------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `accepts`            | 8,192 code units per header value or server offer, 128 preferences per header, 128 parameters per preference or offer, and 128 server offers.                                           | Parsing or negotiation fails with `ParseError`. The module does not select from a truncated list.                                                             |
| `cacheControl`       | 8,192 code units and 64 directives.                                                                                                                                                     | Parsing fails with `ParseError`. Formatting an invalid policy throws `ConfigError`. The response cache skips storage when it cannot parse the origin policy.  |
| `conditionalRequest` | 8,192 code units per entity tag or conditional tag list, with at most 64 tags in the list. A standalone tag's length includes quotes and any weak prefix.                               | A standalone tag fails to parse. An oversized request list supplies no match: `If-Match` fails the precondition and `If-None-Match` does not produce a match. |
| `responseCache`      | A response `Vary` field may contain at most 8,192 code units and 64 names. `Age` may contain at most 16 decimal digits and must fit in a safe integer after conversion to milliseconds. | The original response is returned without storing it.                                                                                                         |

## Explicit response limits

- Set `ConditionalRequest.middleware({ maxBodyBytes })` to bound automatic hashing of already-materialized response bodies. Oversized and streaming bodies do not get a generated ETag. Existing validators still apply.
- Set `ResponseCache.make({ capacity, ttlMilliseconds, maxBodyBytes, vary, publicRoute: true })` per public route. Capacity bounds entries per cache instance. The TTL caps freshness, and `maxBodyBytes` bounds the body bytes stored in each entry. Oversized and streaming bodies are not stored.
- Keep the configured `vary` list small. The fixed parser limit applies to the origin response header, not the configured list or the length of a cache key. Keys include request targets and declared variant header values. Do not enable the public cache for routes whose targets or variants can contain secrets.
- Budget for cache metadata, variant keys, and transient body copies as well as stored body bytes. Capacity and body limits do not guarantee a process memory ceiling. Invalidate the cache after writes that affect its responses. That operation affects one cache instance, not other processes or an upstream CDN.

## Application and host limits

Set header, connection, and timeout limits at the HTTP server or proxy. To limit request body reads, configure Effect's `HttpIncomingMessage.MaxBodySize` on the applicable request boundary. When using Effect's `HttpMiddleware.decompression`, configure `maxDecompressedSize` for the expanded body. These read limits do not reject an unread body before routing. Enforce that requirement at the ingress if the application needs it.

Neither `maxBodyBytes` above limits incoming bodies or rejects an oversized outgoing response. `csrf` checks the request origin and Fetch Metadata without reading the body. `secureHeaders` applies a response header policy, not a transport limit.
