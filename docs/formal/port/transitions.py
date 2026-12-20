"""Stateless typed classifier backed by FSL conformance output from the initial state."""

import json


class Decisions:
    def __init__(self, filename, spec, field):
        with open(filename) as f:
            p = json.load(f)
        if p["spec"] != spec or p["result"] != "conformance" or len(p["states"]) != 1:
            raise ValueError("Expected depth-zero " + spec)
        self.table = {}
        for row in p["vectors"]:
            if row["outcome"]["kind"] != "ok":
                raise ValueError(row)
            a = row["action"]
            key = a["name"], tuple(sorted(a["params"].items()))
            if key in self.table:
                raise ValueError("Duplicate transition")
            self.table[key] = row["outcome"]["state"][field]

    def __call__(self, action, **params):
        return self.table[action, tuple(sorted(params.items()))]
