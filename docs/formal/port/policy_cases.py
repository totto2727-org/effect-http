"""Generate wire-level P/O/S vectors using the independent host-port binding and FSL tables."""

from hashlib import sha256
import itertools
import json
from pathlib import Path
import subprocess
import sys
from cache import ConfigError
from conditional import apply, etag, evaluate, final, matches
from security import CSP, POLICIES, OriginConfigError, apply_security, csrf, merge_vary, security, serialize
from transitions import Decisions


def outcome(call):
    try:
        return {"value": call()}
    except OriginConfigError as e:
        return {"configError": str(e), "cause": True}
    except ConfigError as e:
        return {"configError": str(e)}


def main():
    policy = Decisions(sys.argv[1], "PolicyDecisions", "answer")
    representation = Decisions(sys.argv[2], "Representation", "resultKind")
    rows = []

    def add(op, args, fn):
        rows.append({"op": op, "args": args, "want": outcome(fn)})

    tags = [
        '""',
        'W/""',
        '"a,b"',
        'W/"a,b"',
        'w/"a,b"',
        '"quote\\"',
        '"' + "x" * 8190 + '"',
        '"' + "x" * 8191 + '"',
        'W/"' + "x" * 8188 + '"',
        'W/"' + "x" * 8189 + '"',
    ] + ['"a' + chr(c) + 'b"' for c in range(257)]
    for raw in tags:
        add("tag", raw, lambda: etag(raw))
    etags = [{"kind": k, "value": s} for k, s in itertools.product(["Strong", "Weak"], ["a", "b"])]
    for a, b, strict in itertools.product(etags, etags, [True, False]):
        add("compare", [a, b, strict], lambda: matches(a, b, strict))
    lists = [
        "*",
        " \t*\t",
        '"a,b"',
        'W/"a,b"',
        '"other", "a,b"',
        '"a,b",garbage',
        '"a,b",',
        '"a,b",,"x"',
        '"a,b", "x\x7f"',
        ",".join(['"x"'] * 63 + ['"a,b"']),
        ",".join(['"x"'] * 64 + ['"a,b"']),
    ]
    for raw, kind, header, method in itertools.product(
        lists, [None, "Strong", "Weak"], ["if-match", "if-none-match"], ["GET", "PATCH"]
    ):
        tag = {"kind": kind, "value": "a,b"} if kind else None
        r = {"method": method, "headers": {header: raw}}
        args = {"r": r, "tag": tag, "modified": None, "exists": True}
        add("evaluate", args, lambda: evaluate(r, tag, None, True, policy))
    for date in [
        "Thu, 01 Jan 1970 00:00:00 GMT",
        "Thu, 01 Jan 1970 00:00:01 GMT",
        "Wed, 31 Dec 1969 23:59:59 GMT",
        "Fri, 01 Jan 1970 00:00:00 GMT",
        "Fri, 31 Apr 2026 00:00:00 GMT",
        "Fri, 01 Jan 0100 00:00:00 GMT",
        "Sat, 01 Jan 0000 00:00:00 GMT",
        "Thu, 01 Jan 1970 00:60:00 GMT",
        "Thursday, 01-Jan-70 00:00:00 GMT",
    ]:
        for modified in [None, 999, -1]:
            for header in ["if-modified-since", "if-unmodified-since"]:
                r = {"method": "HEAD", "headers": {header: date}}
                add(
                    "evaluate",
                    {"r": r, "tag": None, "modified": modified, "exists": False},
                    lambda: evaluate(r, None, modified, False, policy),
                )
    valid = {
        "etag": {"kind": "Weak", "value": "abc"},
        "lastModified": {"valid": True, "ms": 999, "wire": "Thu, 01 Jan 1970 00:00:00 GMT"},
    }
    invalid = {"etag": {"kind": "Strong", "value": 'bad"tag'}, "lastModified": {"valid": False}}
    for hs, vs, status, rh in itertools.product(
        [{}, {"etag": '"supplied"'}, {"etag": "bad", "last-modified": "bad"}],
        [valid, invalid, {"lastModified": {"valid": False}}, {}],
        [200, 201],
        [{"if-none-match": "*"}, {"if-match": 'W/"abc"'}, {}],
    ):
        r = {"headers": rh, "method": "GET"}
        response = {
            "status": status,
            "headers": {
                "content-type": "text/plain",
                "content-length": "2",
                "content-encoding": "gzip",
                "transfer-encoding": "chunked",
                "x-keep": "yes",
                **hs,
            },
            "cookie": True,
            "body": [65, 66],
        }
        add(
            "apply",
            {"r": r, "response": response, "validators": vs},
            lambda: apply(response, r, vs, policy, representation),
        )
    for method, body, size, status, tag in itertools.product(
        ["GET", "HEAD", "POST"],
        [None, [], [97], [97, 98], "Raw", "FormData", "Stream"],
        [0, 1],
        [200, 201],
        [None, 'W/"v"'],
    ):
        r = {"method": method, "headers": {}}
        h = {} if tag is None else {"etag": tag}
        response = {"status": status, "headers": h, "cookie": False, "body": body}

        def observe_final():
            seen = []

            def digest(data):
                seen.append(list(data))
                return sha256(data).hexdigest()

            x = final(response, r, size, policy, representation, digest)
            return {"status": x["status"], "tag": x["headers"].get("etag"), "hashed": seen}

        add("final", {"r": r, "response": response, "limit": size}, observe_final)
    raws = [
        "https://app.example/r",
        "http://app.example",
        "HTTPS://APP.EXAMPLE:443/",
        "https://app.example/",
        "https://other.example",
        "null",
        "not absolute",
        "https://app.example:444",
        "https://app.example/path",
        "https://app.example/a/..",
        "https://app.example/?",
        "https://app.example/#",
        "https://app.example/?q=1",
        "https://user@app.example",
        "ftp://app.example",
        "https://例え.example",
    ]
    parsed = dict(
        zip(
            raws,
            json.loads(
                subprocess.check_output(
                    ["node", str(Path(__file__).with_name("web-urls.mjs")), json.dumps(raws)]
                )
            ),
        )
    )
    for target, origin, site, method in itertools.product(
        [raws[0], "not absolute"],
        [None, *raws],
        [None, "same-origin", "same-site", "cross-site", "none"],
        ["POST", "HeAd"],
    ):
        r = {"method": method, "url": target, "origin": origin, "secFetchSite": site}
        config = {"allowedOrigins": ["https://other.example"]}
        add("csrf", {"r": r, "config": config}, lambda: csrf(r, config, parsed.__getitem__, policy))
    for value in raws:
        r = {"method": "OPTIONS", "url": raws[0]}
        config = {"allowedOrigins": [value]}
        add("csrf", {"r": r, "config": config}, lambda: csrf(r, config, parsed.__getitem__, policy))
    for existing in [
        None,
        "origin, ACCEPT, 1, Origin",
        "A, *, origin",
        ",,ORIGIN,sec-fetch-site",
        "9, 0, 2, 9",
    ]:
        for allowed in [True, False]:
            r = {
                "method": "POST",
                "url": raws[0],
                "origin": "https://app.example/" if allowed else "https://other.example",
            }
            decision = csrf(r, {}, parsed.__getitem__, policy)
            add(
                "csrfRoute",
                {"r": r, "vary": existing},
                lambda: {
                    "status": 204 if decision["allowed"] else 403,
                    "calls": int(decision["allowed"]),
                    "vary": merge_vary(existing if decision["allowed"] else None),
                    "control": None if decision["allowed"] else "no-store",
                },
            )
    csp = [
        {},
        {"src-image": ["x"]},
        {"default-src": ["a;b"]},
        {"sandbox": "x"},
        {"object-src": ["'none'"], "default-src": ["'self'", "https://cdn.example"]},
    ]
    for name in sorted(CSP):
        for values in [[], ["x"], ["'none'"], ["'none'", "x"], ["x\n"]]:
            csp.append({name: values})
    for value in csp:
        add("csp", value, lambda: serialize(value, policy))
    configs = [
        {},
        {key: False for key, _, _ in POLICIES},
        {"hsts": {"maxAge": 0, "preload": True, "includeSubDomains": "yes"}},
        {"contentSecurityPolicy": csp[-1]},
    ]
    for key, _, values in POLICIES:
        configs.extend({key: v} for v in [*values, "unsupported", False])
    for age, sub, pre in itertools.product(
        [-1, 0, 31535999, 31536000, 9007199254740992], [None, False, True], [None, False, True]
    ):
        configs.append({"hsts": {"maxAge": age, "includeSubDomains": sub, "preload": pre}})
    for c in configs:
        app = {"x-powered-by": "fixture", "x-frame-options": "HANDLER", "x-keep": "yes"}

        def hp():
            h = security(c, policy)
            return {"raw": dict(h), "applied": apply_security(app, h)}

        add("security", {"config": c, "headers": app}, hp)
    print(json.dumps(rows, separators=(",", ":")))


if __name__ == "__main__":
    main()
