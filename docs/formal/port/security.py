"""O1..O3 and S1..S4. URL parsing is injected; the policy does not implement a URL parser."""

import re
from types import MappingProxyType
from cache import ConfigError, natural


class OriginConfigError(ConfigError):
    def __init__(self, raw, cause):
        super().__init__("Invalid allowed origin: " + raw)
        self.cause = cause


class InvalidUrl(ValueError):
    pass


def normalized(raw, parse, origin_only):
    url = parse(raw)
    if not url:
        raise InvalidUrl("Absolute URL decoding failed")
    if url["protocol"] not in ("http:", "https:") or url["username"] or url["password"]:
        raise InvalidUrl("Expected a credential-free HTTP(S) URL")
    if origin_only and (url["pathname"] != "/" or url["search"] or url["hash"]):
        raise InvalidUrl("Expected a normalized origin without path, query or fragment")
    return url["origin"]


def normalize(raw, parse, origin_only):
    try:
        return normalized(raw, parse, origin_only)
    except InvalidUrl:
        return None


def csrf(request, config, parse, table):
    allowed = set()
    for raw in config.get("allowedOrigins") or []:
        try:
            allowed.add(normalized(raw, parse, True))
        except InvalidUrl as cause:
            raise OriginConfigError(raw, cause) from cause
    if request["method"].upper() in ("GET", "HEAD", "OPTIONS"):
        return {"allowed": True}
    target = normalize(request["url"], parse, False)
    if target is None:
        return {"allowed": False, "reason": "invalid-target"}
    origin = request.get("origin")
    value = normalize(origin, parse, True) if origin is not None else None
    kind = (
        "NoOrigin"
        if origin is None
        else "BadOrigin"
        if value is None
        else "Same"
        if value == target
        else "Listed"
        if value in allowed
        else "Stranger"
    )
    raw = request.get("secFetchSite")
    site = {
        None: "NoSite",
        "same-origin": "SameOrigin",
        "same-site": "SameSite",
        "cross-site": "CrossSite",
    }.get(raw, "BadSite")
    answer = table(
        "originProof", target="ValidTarget" if target is not None else "BadTarget", origin=kind, site=site
    )
    reasons = {
        "InvalidTarget": "invalid-target",
        "InvalidOrigin": "invalid-origin",
        "UntrustedOrigin": "untrusted-origin",
        "Contradiction": "contradictory-metadata",
        "MissingProof": "missing-proof",
    }
    return {"allowed": True} if answer == "Allow" else {"allowed": False, "reason": reasons[answer]}


def merge_vary(value):
    parts = [x.strip() for x in (value or "").split(",")]
    if "*" in parts:
        return value
    merged = {p.lower(): p for p in [*parts, "Origin", "Sec-Fetch-Site"] if p}
    return ", ".join(merged.values())


CSP = set(
    "default-src base-uri child-src connect-src font-src form-action frame-ancestors frame-src img-src manifest-src media-src object-src script-src script-src-attr script-src-elem style-src style-src-attr style-src-elem worker-src sandbox upgrade-insecure-requests block-all-mixed-content".split()
)
VALUELESS = {"upgrade-insecure-requests", "block-all-mixed-content"}
POLICIES = [
    ("frameOptions", "x-frame-options", ["DENY", "SAMEORIGIN"]),
    (
        "referrerPolicy",
        "referrer-policy",
        ["no-referrer", "same-origin", "strict-origin", "strict-origin-when-cross-origin"],
    ),
    (
        "crossOriginOpenerPolicy",
        "cross-origin-opener-policy",
        ["same-origin", "same-origin-allow-popups", "unsafe-none"],
    ),
    (
        "crossOriginResourcePolicy",
        "cross-origin-resource-policy",
        ["same-origin", "same-site", "cross-origin"],
    ),
]


def serialize(policy, table):
    if not policy:
        raise ConfigError("Content Security Policy must contain at least one directive")
    directives = []
    for name, values in policy.items():
        if name not in CSP or not isinstance(values, list):
            raise ConfigError("Invalid CSP directive: " + name)
        kind = "Valueless" if name in VALUELESS else "Sandbox" if name == "sandbox" else "Sources"
        if any(
            not isinstance(v, str) or not re.fullmatch(r"[\x21-\x2b\x2d-\x3a\x3c-\x7e]+", v) for v in values
        ):
            tokens = "BadToken"
        elif not values:
            tokens = "Empty"
        elif "'none'" in values:
            tokens = "NoneOnly" if len(values) == 1 else "MixedNone"
        else:
            tokens = "Source"
        verdict = table("csp", directive=kind, tokens=tokens)
        if verdict != "CspAccepted":
            raise ConfigError(
                {
                    "TokenInvalid": f"Invalid CSP value for {name}",
                    "NeedEmpty": f"{name} does not accept values",
                    "NeedSources": f"{name} requires a source expression",
                    "NoneMixed": "'none' must be the only source expression",
                }[verdict]
            )
        directives.append(" ".join([name, *values]))
    return "; ".join(directives)


def security(config, table):
    out = {"x-content-type-options": "nosniff"}
    for key, field, values in POLICIES:
        v = config.get(key)
        if v is False:
            continue
        if v is None:
            v = values[0]
        if v not in values:
            raise ConfigError("Invalid " + field + " policy")
        out[field] = v
    hsts = config.get("hsts")
    if hsts is not None:
        age = hsts.get("maxAge")
        sub = hsts.get("includeSubDomains")
        pre = hsts.get("preload")
        if (sub is not None and type(sub) != bool) or (pre is not None and type(pre) != bool):
            raise ConfigError("Invalid HSTS configuration")
        v = table(
            "hsts",
            age="InvalidAge" if not natural(age) else "Short" if age < 31536000 else "Year",
            subdomains=bool(sub),
            preload=bool(pre),
        )
        if v != "HstsAccepted":
            raise ConfigError(
                "Invalid HSTS configuration"
                if v == "HstsInvalid"
                else "HSTS preload requires subdomains and at least one year"
            )
        out["strict-transport-security"] = (
            f"max-age={int(age)}" + ("; includeSubDomains" if sub else "") + ("; preload" if pre else "")
        )
    if config.get("contentSecurityPolicy") is not None:
        out["content-security-policy"] = serialize(config["contentSecurityPolicy"], table)
    return MappingProxyType(out)


def apply_security(app_headers, policy):
    return {**{k: v for k, v in app_headers.items() if k != "x-powered-by"}, **policy}
