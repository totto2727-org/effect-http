"""C1..C2 and R1..R5 implementation over normalized request/response and clock ports."""

from collections import OrderedDict
from copy import deepcopy
import math
import re

from httpdate import parse_http_date

OWS = " \t"
TOKEN = re.compile(r"[!#$%&'*+.^_`|~a-zA-Z0-9-]+")
ASCII = re.compile(r"[\x20-\x7e\t]*")
SAFE_MAX = 9007199254740991
FLAGS = dict(
    zip(
        "public private no-cache no-store must-revalidate proxy-revalidate immutable no-transform only-if-cached".split(),
        "public private noCache noStore mustRevalidate proxyRevalidate immutable noTransform onlyIfCached".split(),
    )
)
SECONDS = {"max-age": "maxAge", "s-maxage": "sMaxAge", "min-fresh": "minFresh"}
BLOCKED = set(
    "authorization cookie range if-range if-match if-none-match if-modified-since if-unmodified-since pragma cache-control".split()
)


class ParseError(ValueError):
    pass


class ConfigError(ValueError):
    pass


def natural(x):
    return type(x) in (int, float) and 0 <= x <= SAFE_MAX and int(x) == x


def safe_seconds(digits):
    n = digits.lstrip("0") or "0"
    if len(n) > len(str(SAFE_MAX)):
        return None
    value = int(n)
    return value if value <= SAFE_MAX else None


def parse_control(raw, decide):
    if len(raw) > 8192 or not ASCII.fullmatch(raw):
        raise ParseError("Invalid header bytes or length")
    parts = raw.split(",")
    if len(parts) > 64:
        raise ParseError("Too many directives")
    if not raw.strip(OWS):
        raise ParseError("Empty Cache-Control")
    values = {}
    for part in parts:
        left, equals, right = part.partition("=")
        name, arg = left.strip(OWS).lower(), right.strip(OWS)
        key = FLAGS.get(name, SECONDS.get(name, "maxStale" if name == "max-stale" else name))
        kind = (
            "Flag"
            if name in FLAGS
            else "Seconds"
            if name in SECONDS
            else "MaxStale"
            if name == "max-stale"
            else "Extension"
        )
        n = None
        if not TOKEN.fullmatch(name) or (equals and not re.fullmatch(r'(?:[0-9]+|"[0-9]+")', arg)):
            shape = "Malformed"
        elif not equals:
            shape = "Bare"
        else:
            n = safe_seconds(arg.strip('"'))
            shape = "Overflow" if n is None else "ValidSeconds"
        verdict = decide("member", kind=kind, argument=shape, repeated=key in values)
        if verdict == "SetFlag":
            values[key] = True
        elif verdict == "SetSeconds":
            values[key] = n
        else:
            raise ParseError(
                {
                    "BadMember": "Malformed directive",
                    "Duplicate": f"Duplicate {name}",
                    "UnknownName": f"Unsupported directive {name}",
                    "MissingValue": f"Missing value for {name}",
                    "UnexpectedValue": f"Unexpected value for {name}",
                    "InvalidSeconds": "Invalid seconds",
                }[verdict]
            )
    if values.get("public") and values.get("private"):
        raise ParseError("Conflicting visibility")
    return values


def format_control(config):
    parts = [name for name, key in FLAGS.items() if config.get(key)]
    for name, key in {**SECONDS, "max-stale": "maxStale"}.items():
        value = config.get(key)
        if value is None:
            continue
        if name == "max-stale" and value is True:
            parts.append(name)
        elif natural(value):
            parts.append(f"{name}={int(value)}")
        else:
            raise ConfigError("Invalid Cache-Control configuration")
    if not parts or (config.get("public") and config.get("private")):
        raise ConfigError("Invalid Cache-Control configuration")
    return ", ".join(parts)


class Cache:
    def __init__(self, options, decide):
        self.decide = decide
        self.capacity, self.ttl, self.limit = (
            options["capacity"],
            options["ttlMilliseconds"],
            options["maxBodyBytes"],
        )
        if (
            options.get("publicRoute") is not True
            or not natural(self.capacity)
            or self.capacity == 0
            or not natural(self.limit)
            or type(self.ttl) not in (int, float)
            or not math.isfinite(self.ttl)
            or self.ttl <= 0
        ):
            raise ConfigError("Invalid route cache configuration")
        names = options["vary"]
        if not isinstance(names, list) or any(
            not isinstance(n, str)
            or not TOKEN.fullmatch(n.lower())
            or n.lower() in ("authorization", "cookie")
            for n in names
        ):
            raise ConfigError("Invalid Vary declaration")
        self.vary = sorted({n.lower() for n in names})
        self.generation, self.entries = 0, OrderedDict()

    def invalidate(self):
        self.generation += 1
        self.entries.clear()

    def begin(self, request, now):
        h = request["headers"]
        if (
            self.decide(
                "lookup",
                isGet=request["method"] == "GET",
                resolved=request.get("href") is not None,
                blocked=not BLOCKED.isdisjoint(h),
            )
            != "Eligible"
        ):
            return None, None
        key = (
            self.generation,
            request["method"],
            request["original"],
            request["href"],
            h.get("host", ""),
            tuple((k, h.get(k)) for k in self.vary),
        )
        stored = self.entries.get(key)
        if stored:
            r, t1, age0, expiry, store_expiry = stored
            if now >= store_expiry:
                del self.entries[key]
            else:
                self.entries.move_to_end(key)
                if now < expiry:
                    hit = deepcopy(r)
                    seconds = math.floor((max(0, now - t1) + age0) / 1000)
                    hit["headers"]["age"] = str(seconds)
                    return None, hit
        return (key, now), None

    def finish(self, ticket, response, t1):
        if ticket is None:
            return response
        key, t0 = ticket
        h, body = response["headers"], response["body"]
        vary = h.get("vary")
        declared = [] if vary is None else [n.strip(OWS).lower() for n in vary.split(",")]
        valid = vary is None or (
            len(vary) <= 8192
            and bool(ASCII.fullmatch(vary))
            and len(declared) <= 64
            and all(n in self.vary and n != "*" for n in declared)
        )
        accept = self.decide(
            "admission",
            okStatus=response["status"] == 200,
            hasCookie=response["cookie"] or "set-cookie" in h,
            hasExpires="expires" in h,
            boundedBody=(body is None or isinstance(body, list) and len(body) <= self.limit),
            eventStream=h.get("content-type", "").lower().startswith("text/event-stream"),
            validVary=valid,
        )
        if accept != "Eligible":
            return response
        try:
            policy = parse_control(h["cache-control"], self.decide) if "cache-control" in h else {}
        except ParseError:
            return response
        source = self.decide("lifetime", shared="sMaxAge" in policy, specified="maxAge" in policy)
        seconds = policy.get({"SharedTtl": "sMaxAge", "OriginTtl": "maxAge", "ConfigTtl": ""}[source])
        lifetime = self.ttl if seconds is None else min(self.ttl, seconds * 1000.0)
        age = h.get("age", "0")
        date = parse_http_date(h["date"]) if "date" in h else t1
        time_ok = (
            bool(re.fullmatch(r"[0-9]{1,16}", age)) and int(age) <= SAFE_MAX // 1000 and date is not None
        )
        corrected = int(age) * 1000 + max(0, t1 - t0) if time_ok else 0
        apparent = max(0, t1 - date) if time_ok else 0
        age0 = (
            apparent
            if self.decide("selectAge", apparentGreater=apparent > corrected) == "ApparentAge"
            else corrected
        )
        remain = lifetime - age0
        ok = self.decide(
            "publish",
            policyAllows=not any(policy.get(k) for k in ("private", "noCache", "noStore")),
            validTime=time_ok,
            positiveRemaining=remain > 0,
            current=self.generation == key[0],
        )
        if ok != "Eligible":
            return response
        output = deepcopy(response)
        if self.vary:
            output["headers"]["vary"] = ", ".join(self.vary)
        self.entries[key] = deepcopy(output), t1, age0, t1 + remain, t1 + self.ttl
        self.entries.move_to_end(key)
        while len(self.entries) > self.capacity:
            self.entries.popitem(last=False)
        return output
