"""Executable foreign HTTP binding of the reference composition (X), with a WSGI entry point."""

from functools import lru_cache
from http import HTTPStatus
import json
from pathlib import Path
import subprocess
from wsgiref.util import request_uri

from cache import Cache, format_control
from conditional import final
from negotiation import Fold
from security import apply_security, csrf, merge_vary, security
from transitions import Decisions


@lru_cache(maxsize=64)
def parse_url(raw):
    # Use exactly the URL host port, not the Effect implementation or a substitute authority parser.
    return json.loads(
        subprocess.check_output(["node", str(Path(__file__).with_name("web-urls.mjs")), json.dumps([raw])])
    )[0]


def response(status, headers, body=None):
    return {"status": status, "headers": headers, "body": body, "cookie": False}


class Peer:
    def __init__(self, tables):
        self.rule = Decisions(tables / "policies.json", "PolicyDecisions", "answer")
        self.cache_rules = Decisions(tables / "cacheRules.json", "CacheRules", "verdict")
        self.rep = Decisions(tables / "representation.json", "Representation", "resultKind")
        self.neg = Fold(json.loads((tables / "fold.json").read_text()))
        self.policy = security({}, self.rule)
        self.control = format_control({"public": True, "maxAge": 1})
        self.reset()

    def reset(self):
        self.cache = Cache(
            {
                "publicRoute": True,
                "capacity": 1,
                "maxBodyBytes": 2,
                "ttlMilliseconds": 10000,
                "vary": ["accept-language"],
            },
            self.cache_rules,
        )
        self.now, self.calls = 0, 0

    def origin(self, method, headers):
        self.calls += 1
        if method == "POST":
            return response(204, {"cache-control": self.control})
        selected = self.neg.evaluate(
            {"kind": "language", "header": headers.get("accept-language"), "offers": ["en", "ja"]}
        )["negotiate"]
        if "error" in selected:
            return response(400, {})
        if selected["ok"] is None:
            return response(406, {})
        body = list(selected["ok"].encode("ascii"))
        return response(
            200,
            {
                "cache-control": self.control,
                "vary": "Accept-Language",
                "content-type": "text/plain",
                "x-powered-by": "fixture",
            },
            body,
        )

    def process(self, r):
        h = r["headers"]
        decision = csrf(
            {
                "method": r["method"],
                "url": r["href"],
                "origin": h.get("origin"),
                "secFetchSite": h.get("sec-fetch-site"),
            },
            {},
            parse_url,
            self.rule,
        )
        if decision["allowed"]:
            ticket, out = self.cache.begin(r, self.now)
            if out is None:
                out = self.cache.finish(ticket, self.origin(r["method"], h), self.now)
        else:
            out = response(403, {"cache-control": "no-store"})
        out["headers"]["vary"] = merge_vary(out["headers"].get("vary"))
        out["headers"] = apply_security(out["headers"], self.policy)
        return final(out, r, 2, self.rule, self.rep) if decision["allowed"] else out

    def __call__(self, environ, start_response):
        h = {k[5:].replace("_", "-").lower(): v for k, v in environ.items() if k.startswith("HTTP_")}
        # The standard WSGI request port supplies the resolved target. This test route has no query string.
        uri = request_uri(environ)
        out = self.process(
            {"method": environ["REQUEST_METHOD"], "original": environ["PATH_INFO"], "href": uri, "headers": h}
        )
        start_response(f"{out['status']} {HTTPStatus(out['status']).phrase}", list(out["headers"].items()))
        return [bytes(out["body"] or [])]
