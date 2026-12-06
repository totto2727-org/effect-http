"""Use the package-free Python service as a second FSL conformance target over loopback HTTP."""

from collections import deque
from hashlib import sha256
from http.client import HTTPConnection
import json
from pathlib import Path
import sys
from threading import Thread
from wsgiref.simple_server import make_server, WSGIRequestHandler

from peer import Peer


class Quiet(WSGIRequestHandler):
    def log_message(self, format, *args):
        pass


def check(actual, expected, trace):
    if actual != expected:
        raise AssertionError((trace, actual, expected))


def prefixes(plan):
    key = lambda s: tuple(sorted(s.items()))
    ids = {key(s["state"]): s["id"] for s in plan["states"]}
    links = {s["id"]: [] for s in plan["states"]}
    for v in plan["vectors"]:
        if v["outcome"]["kind"] == "ok":
            links[v["state"]].append((ids[key(v["outcome"]["state"])], v))
    root = next(s["id"] for s in plan["states"] if s["depth"] == 0)
    q, paths = deque([root]), {root: []}
    while q:
        source = q.popleft()
        for target, vector in links[source]:
            if target not in paths:
                paths[target] = paths[source] + [vector]
                q.append(target)
    check(len(paths), len(ids), "connected state graph")
    return paths


LANG = {"English": "en", "Japanese": "ja"}
BODY = {"EnBody": "en", "JaBody": "ja", "Cold": ""}
STATUS = {"Written": 204, "Forbidden": 403, "Unchanged": 304, "Representation": 200}


def run(tables):
    plan = json.loads((tables / "route.json").read_text())
    check(plan["spec"], "PublicRoute", "model")
    paths = prefixes(plan)
    app = Peer(tables)
    requests = 0
    with make_server("127.0.0.1", 0, app, handler_class=Quiet) as server:
        thread = Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:

            def request(choice, kind):
                nonlocal requests
                requests += 1
                lang = LANG[choice]
                etag = '"' + sha256(lang.encode()).hexdigest() + '"'
                host = f"127.0.0.1:{server.server_port}"
                extra = {
                    "Ordinary": {},
                    "Authenticated": {"Authorization": "fixture"},
                    "CookieBearing": {"Cookie": "lang=fixture"},
                    "MatchingTag": {"If-None-Match": "W/" + etag},
                    "WrongTag": {"If-None-Match": '"other"'},
                    "AllowedWrite": {"Origin": "http://" + host},
                    "DeniedWrite": {},
                }[kind]
                conn = HTTPConnection("127.0.0.1", server.server_port, timeout=5)
                try:
                    before = app.calls
                    conn.request(
                        "POST" if kind.endswith("Write") else "GET",
                        "/resource",
                        headers={"Accept-Language": lang, **extra},
                    )
                    result = conn.getresponse()
                    return (
                        result.status,
                        result.read().decode(),
                        result.getheader("Age"),
                        result.getheader("ETag"),
                        app.calls - before,
                        result.getheader("Cache-Control"),
                        result.getheader("Vary").lower(),
                        result.getheader("X-Powered-By"),
                        result.getheader("X-Content-Type-Options"),
                    )
                finally:
                    conn.close()

            for vector in plan["vectors"]:
                for probe in LANG:
                    app.reset()
                    for step in [*paths[vector["state"]], vector]:
                        op, answer = step["action"], step["outcome"]["state"]
                        if op["name"] == "invalidate":
                            app.cache.invalidate()
                            continue
                        if op["name"] == "advanceOneSecond":
                            app.now += 1000
                            continue
                        check(op["name"], "request", step)
                        choice, kind = op["params"]["choice"], op["params"]["kind"]
                        state = answer["response"]
                        hash_tag = '"' + sha256(LANG[choice].encode()).hexdigest() + '"'
                        vary = (
                            "origin, sec-fetch-site"
                            if state in ("Forbidden", "Written")
                            else "accept-language, origin, sec-fetch-site"
                        )
                        expected = (
                            STATUS[state],
                            BODY[answer["body"]],
                            "0" if answer["delivery"] == "UsedCache" else None,
                            hash_tag if state in ("Representation", "Unchanged") else None,
                            int(answer["delivery"] == "RanOrigin"),
                            "no-store" if state == "Forbidden" else "public, max-age=1",
                            vary,
                            None,
                            "nosniff",
                        )
                        check(request(choice, kind), expected, step)
                    observed = request(probe, "Ordinary")
                    hit = BODY[vector["outcome"]["state"]["resident"]] == LANG[probe]
                    check(
                        (observed[0], observed[1], observed[2], observed[4]),
                        (200, LANG[probe], "0" if hit else None, int(not hit)),
                        (vector, "post-state probe", probe),
                    )
        finally:
            server.shutdown()
            thread.join(5)
    print(
        f"Python HTTP peer agreed: {len(plan['states'])} states, {len(plan['vectors'])} transitions, {requests} loopback requests; no Effect or TypeScript package imports"
    )


if __name__ == "__main__":
    run(Path(sys.argv[1]))
