"""Language-neutral Cache-Control and cache traces, derived from the executable C/R port."""

import itertools
import json
import sys
from cache import BLOCKED, FLAGS, SECONDS, Cache, ConfigError, ParseError, format_control, parse_control
from transitions import Decisions


def result(call):
    try:
        return {"ok": call()}
    except (ParseError, ConfigError) as e:
        return {"error": type(e).__name__, "message": str(e)}


def controls():
    for name in [*FLAGS, *SECONDS, "max-stale", "custom"]:
        for arg in ["", "=1", "=000", '="60"', "=9007199254740992", '="x"', "="]:
            for prefix in ["", name + ", ", "public, private, "]:
                yield prefix + name.upper() + arg
    yield from [
        "\t",
        "public\n",
        "max-age=1,",
        "public" + " " * 8186,
        "public" + " " * 8187,
        ",".join(["public"] * 64),
        ",".join(["public"] * 65),
        ",",
        "\x00",
        "max-age=0,MAX-AGE=",
        "max-age=" + "0" * 8184,
        "min-fresh=9007199254740991",
    ]


def response(body=None, h=None, cookie=False, status=200):
    return {"body": body, "headers": h or {}, "cookie": cookie, "status": status}


def request(method="GET", h=None, path="/resource", host="cache.example", valid=True):
    return {
        "method": method,
        "headers": {"host": host, **(h or {})},
        "original": path,
        "href": ("http://" + host + path if valid else None),
    }


OPTIONS = {
    "publicRoute": True,
    "capacity": 2,
    "maxBodyBytes": 2,
    "ttlMilliseconds": 10000,
    "vary": ["x-view"],
}
R = request()
FIRST = response([1])
PROBE = response([2], {"cache-control": "no-store"})


def step(r=R, origin=PROBE, start=0, finish=None):
    return {"request": r, "origin": origin, "start": start, "finish": start if finish is None else finish}


def scenarios():
    for name in sorted(BLOCKED):
        yield OPTIONS, [step(origin=FIRST), step(request(h={name: ""})), step()]
    for method in ["HEAD", "POST", "QUERY"]:
        yield OPTIONS, [step(origin=FIRST), step(request(method)), step()]
    yield OPTIONS, [step(request(host="[", valid=False), FIRST), step(request(host="[", valid=False))]
    for r in [
        response(None),
        response([]),
        response([1, 2]),
        response([1, 2, 3]),
        response("Stream"),
        response("FormData"),
        response("Raw"),
        response([1], cookie=True),
        response([1], status=203),
    ]:
        yield OPTIONS, [step(origin=r), step()]
    for key, values in {
        "cache-control": [
            "public",
            "private",
            "no-store",
            "no-cache",
            "max-age=0",
            "max-age=2,s-maxage=0",
            "private=1",
            "max-age=1,max-age=2",
            "custom",
        ],
        "set-cookie": ["", "example=1"],
        "expires": ["", "Thu, 01 Jan 1970 00:00:02 GMT"],
        "content-type": ["TEXT/EVENT-STREAM;charset=utf-8", "text/plain"],
        "vary": [
            "x-view",
            "",
            "*",
            "x-view, x-other",
            "X-View, X-VIEW",
            "x-view\n",
            ",".join(["x-view"] * 64),
            ",".join(["x-view"] * 65),
        ],
        "age": ["0", "1", "00001", "0\n", "+1", "1.5", "9" * 17, "9007199254741"],
        "date": [
            "Thu, 01 Jan 1970 00:00:00 GMT",
            "Fri, 01 Jan 1970 00:00:00 GMT",
            "Thu, 01 Jan 1970 24:00:00 GMT",
        ],
    }.items():
        for value in values:
            yield OPTIONS, [step(origin=response([1], {key: value})), step()]
    for policy, age, date, (start, finish), probe in itertools.product(
        ["max-age=3", "max-age=3, s-maxage=2", "public"],
        ["0", "1"],
        [None, "Thu, 01 Jan 1970 00:00:00 GMT"],
        [(0, 0), (500, 999), (1000, 500)],
        [0, 999, 1000, 1999.999, 2000, 3000, 10000],
    ):
        h = {"cache-control": policy, "age": age}
        if date is not None:
            h["date"] = date
        yield OPTIONS, [step(origin=response([1], h), start=start, finish=finish), step(start=probe)]
    # Distinguish absent and empty variant values, sort/dedupe Vary, touch LRU, invalidate.
    ra, rb, rc = R, request(h={"x-view": ""}), request(h={"x-view": "dark"})
    yield (
        {**OPTIONS, "vary": ["X-View", "X-Mode", "x-view"]},
        [
            step(ra, FIRST),
            step(rb, response([3])),
            step(ra),
            step(rc, response([4])),
            step(rb),
            step(ra),
            {"invalidate": True},
            step(ra),
        ],
    )
    yield OPTIONS, [{**step(origin=FIRST), "mutateReturned": 9}, {**step(), "mutateReturned": 8}, step()]
    yield (
        OPTIONS,
        [step(R, FIRST), step(request(path="/other")), step(request(host="other.example")), step(R)],
    )


def observe(r, origin_called):
    return {
        "status": r["status"],
        "body": r["body"],
        "cookie": r["cookie"],
        "origin": origin_called,
        "age": r["headers"].get("age"),
        "vary": r["headers"].get("vary"),
        "control": r["headers"].get("cache-control"),
    }


def main():
    table = Decisions(sys.argv[1], "CacheRules", "verdict")
    parses = [{"raw": s, "want": result(lambda: parse_control(s, table))} for s in controls()]
    config_inputs = [
        {},
        {"public": True, "private": True},
        {"noStore": False},
        {"maxStale": True},
        {"maxAge": -1},
        {"maxAge": 1.2},
        {"maxAge": 9007199254740992},
        {
            **dict.fromkeys(FLAGS.values(), True),
            "private": False,
            **dict.fromkeys(SECONDS.values(), 0),
            "maxStale": 10,
        },
    ]
    config_inputs.extend(
        {key: value} for key in [*SECONDS.values(), "maxStale"] for value in [0, 9007199254740991]
    )
    formats = [{"config": c, "want": result(lambda: format_control(c))} for c in config_inputs]
    caches = []
    for options, steps in scenarios():
        cache = Cache(options, table)
        for op in steps:
            if op.get("invalidate"):
                cache.invalidate()
                continue
            ticket, r = cache.begin(op["request"], op["start"])
            called = r is None
            if called:
                r = cache.finish(ticket, op["origin"], op["finish"])
            op["want"] = observe(r, called)
            if "mutateReturned" in op:
                # Snapshot this observation before mutating the returned bytes.
                op["want"]["body"] = list(r["body"])
                r["body"][0] = op["mutateReturned"]
        caches.append({"options": options, "steps": steps})
    configs = []
    for update in [
        {"publicRoute": False},
        {"capacity": 0},
        {"capacity": 1.5},
        {"maxBodyBytes": -1},
        {"ttlMilliseconds": 0},
        {"ttlMilliseconds": 0.5},
        {"vary": [""]},
        {"vary": ["COOKIE"]},
        {"vary": ["Authorization"]},
        {"vary": ["x-view\n"]},
        {"vary": ["K"]},
        {"vary": ["*"]},
        {"vary": ["x-view"] * 65},
    ]:
        options = {**OPTIONS, **update}
        configs.append({"options": options, "want": result(lambda: bool(Cache(options, table)))})
    print(
        json.dumps(
            {"parses": parses, "formats": formats, "caches": caches, "configs": configs},
            separators=(",", ":"),
        )
    )


if __name__ == "__main__":
    main()
