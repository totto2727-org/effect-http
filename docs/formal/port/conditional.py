"""P1..P4: classify real validators, execute FSL priorities, render the selected representation."""

from copy import deepcopy
from hashlib import sha256
import re
from cache import ConfigError, natural
from httpdate import parse_http_date

ETAG = re.compile(r'(W/)?"([\x21\x23-\x7e\x80-\xff]*)"')
LIST_BYTES = re.compile(r"[\t\x20-\x7e\x80-\xff]*")


def etag(raw):
    if not isinstance(raw, str) or len(raw) > 8192:
        return None
    m = ETAG.fullmatch(raw)
    return {"kind": "Weak" if m[1] else "Strong", "value": m[2]} if m else None


def matches(a, b, strong=False):
    return a["value"] == b["value"] and (not strong or a["kind"] == b["kind"] == "Strong")


def taglist(raw, tag):
    if raw is None:
        return "AbsentList"
    if len(raw) > 8192 or not LIST_BYTES.fullmatch(raw):
        return "BadList"
    text = raw.strip(" \t")
    if text == "*":
        return "Star"
    items = []
    while text:
        m = ETAG.match(text)
        if not m:
            return "BadList"
        items.append(etag(m[0]))
        if len(items) > 64:
            return "BadList"
        text = text[m.end() :].lstrip(" \t")
        if not text:
            break
        if not text.startswith(","):
            return "BadList"
        text = text[1:].lstrip(" \t")
        if not text:
            return "BadList"
    if not items:
        return "BadList"
    if tag and any(matches(tag, t, True) for t in items):
        return "StrongEqual"
    if tag and any(matches(tag, t) for t in items):
        return "WeakEqual"
    return "Different"


def date_relation(raw, modified):
    if modified is None or raw is None:
        return "NoDate"
    value = parse_http_date(raw)
    if value is None:
        return "BadDate"
    rounded = modified // 1000 * 1000
    return "Earlier" if value < rounded else "Equal" if value == rounded else "Later"


def evaluate(request, tag, modified, exists, table):
    h = request["headers"]
    return table(
        "preconditions",
        retrieval=request["method"] in ("GET", "HEAD"),
        present=exists,
        ifMatch=taglist(h.get("if-match"), tag),
        ifNone=taglist(h.get("if-none-match"), tag),
        unmodified=date_relation(h.get("if-unmodified-since"), modified),
        modified=date_relation(h.get("if-modified-since"), modified),
    )


def apply(response, request, validators, table, represent):
    output = deepcopy(response)
    h = output["headers"]
    if "etag" not in h and validators.get("etag") is not None:
        tag = validators["etag"]
        raw = ("W/" if tag["kind"] == "Weak" else "") + '"' + tag["value"] + '"'
        if not etag(raw):
            raise ConfigError("Invalid ETag")
        h["etag"] = raw
    # A host Date port provides valid/value/wire (ECMAScript Date.toUTCString in the JS binding).
    lm = validators.get("lastModified")
    if "last-modified" not in h and lm is not None:
        if not lm["valid"]:
            raise ConfigError("Invalid Last-Modified")
        h["last-modified"] = lm["wire"]
    decision = (
        evaluate(
            request,
            etag(h.get("etag")),
            parse_http_date(h["last-modified"]) if "last-modified" in h else None,
            validators.get("exists", True),
            table,
        )
        if response["status"] == 200
        else "Proceed"
    )
    rendered = represent("render", success=response["status"] == 200, decision=decision)
    if rendered == "Preserve":
        return output
    for name in ["content-length", "content-type", "transfer-encoding"] + (
        ["content-encoding"] if rendered == "Empty412" else []
    ):
        h.pop(name, None)
    output["status"] = 304 if rendered == "Empty304" else 412
    output["body"] = None
    return output


def final(response, request, limit, table, represent, digest_hex=lambda data: sha256(data).hexdigest()):
    if not natural(limit):
        raise ConfigError("Invalid body limit")
    body = response["body"]
    known = body is None or isinstance(body, list)
    op = represent(
        "prepare",
        method={"GET": "Get", "HEAD": "Head"}.get(request["method"], "Other"),
        success=response["status"] == 200,
        hasTag="etag" in response["headers"],
        knownBytes=known,
        withinLimit=known and len(body or []) <= limit,
    )
    if op == "Untouched":
        return deepcopy(response)
    validators = (
        {"etag": {"kind": "Strong", "value": digest_hex(bytes(body or []))}} if op == "HashThenApply" else {}
    )
    return apply(response, request, validators, table, represent)
