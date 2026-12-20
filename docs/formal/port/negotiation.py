"""Portable A1..A4 reference. Load FSL transitions, then parse or negotiate arbitrary inputs.

CLI: python3 negotiation.py fold.json < inputs.ndjson > results.ndjson
Each input is {kind, header, offers}. Missing wire input is JSON null. No HTTP implementation is imported.
"""

import json
import re
import sys


class Invalid(ValueError):
    pass


class Fold:
    def __init__(self, plan):
        if plan['spec'] != 'NegotiationFold' or plan['result'] != 'conformance':
            raise ValueError('Expected NegotiationFold conformance data')
        states = {row['id']: row['state'] for row in plan['states']}
        self.operations = {}
        for vector in plan['vectors']:
            action = vector['action']
            before = states[vector['state']]['mode']
            outcome = vector['outcome']
            if outcome['kind'] != 'ok':
                raise ValueError(vector)
            after = outcome['state']
            address = before, action['name'], tuple(sorted(action['params'].items()))
            outputs = after['mode'], after['output']
            if self.operations.setdefault(address, outputs) != outputs:
                raise ValueError('Projected operation depends on discarded history')
        if len(self.operations) != 3 * (5 + 2 * 3 * 3 + 3):
            raise ValueError('Missing projected operation')

    def step(self, mode, action, **params):
        return self.operations[mode, action, tuple(sorted(params.items()))]

    def split(self, text, delimiter, failure):
        pieces, begin, mode = [], 0, 'Outside'
        for i, char in enumerate(text):
            mode, event = self.step(mode, 'scan', symbol=SYMBOL.get(char, 'Ordinary'))
            if event == delimiter:
                pieces.append(text[begin:i].strip(OWS))
                begin = i + 1
        if mode != 'Outside':
            raise Invalid(failure)
        return pieces + [text[begin:].strip(OWS)]

    def member(self, kind, raw, offered):
        parts = self.split(raw, 'PartEnd', 'Invalid preference value')
        value = parts[0].lower()
        if len(parts) > 129 or not valid_value(kind, value, offered):
            raise Invalid('Invalid preference value')
        values, quality = {}, None
        for part in parts[1:]:
            key, equals, raw_value = part.partition('=')
            name, wire = key.strip(OWS).lower(), raw_value.strip(OWS)
            if not equals or not TOKEN.fullmatch(name):
                raise Invalid('Invalid parameter')
            if name == 'q':
                if offered or quality is not None or not QUALITY.fullmatch(wire):
                    raise Invalid('Invalid quality')
                base, _, frac = wire.partition('.')
                quality = int(base) * 1000 + int(frac.ljust(3, '0'))
                continue
            if kind != 'mediaType' or quality is not None or name in values:
                raise Invalid('Unsupported or duplicate parameter')
            wire = wire.lower() if name == 'charset' else wire
            if TOKEN.fullmatch(wire):
                values[name] = wire
            elif QUOTED.fullmatch(wire):
                values[name] = re.sub(r'\\(.)', r'\1', wire[1:-1])
            else:
                raise Invalid('Invalid parameter value')
        return value, values, 1000 if quality is None else quality

    def parse(self, kind, raw):
        if raw is None:
            return True, []
        if not bounded(raw):
            raise Invalid('Invalid or oversized header')
        if not raw.strip(OWS):
            return False, []
        members = self.split(raw, 'MemberEnd', 'Invalid or excessive preference list')
        if len(members) > 128:
            raise Invalid('Invalid or excessive preference list')
        return False, [self.member(kind, s, False) for s in members]

    def effective(self, kind, offer, missing, preferences):
        if missing:
            return 1000
        rank, quality = -1, 0
        for value, parameters, q in preferences:
            r = specificity(kind, value, parameters, offer)
            _, event = self.step('Outside', 'considerRange', matched=r >= 0, rank=compare(r, rank), quality=compare(q, quality))
            if event == 'Replace':
                rank, quality = r, q
        if kind == 'encoding' and offer[0] == 'identity' and rank < 1:
            return 0 if rank == 0 and quality == 0 else 1000
        return quality

    def evaluate(self, case):
        kind, header, offers = case['kind'], case['header'], case['offers']
        try:
            missing, prefs = self.parse(kind, header)
            parsed = {'kind': kind, 'missing': missing, 'preferences': [
                {'value': value, 'parameters': parameters, 'quality': quality / 1000} for value, parameters, quality in prefs
            ]}
        except Invalid as error:
            result = {'error': {'kind': kind, 'reason': str(error)}}
            return {'parse': result, 'negotiate': result}
        try:
            if not isinstance(offers, list) or len(offers) > 128:
                raise Invalid('Too many offers')
            winner, quality = None, 0
            for text in offers:
                if not bounded(text):
                    raise Invalid('Invalid or oversized offer')
                q = self.effective(kind, self.member(kind, text, True), missing, prefs)
                if self.step('Outside', 'considerOffer', quality=compare(q, quality))[1] == 'Replace':
                    winner, quality = text, q
            selected = {'ok': winner}
        except Invalid as error:
            selected = {'error': {'kind': kind, 'reason': str(error)}}
        return {'parse': {'ok': parsed}, 'negotiate': selected}


OWS = ' \t'
SYMBOL = {'"': 'Quote', '\\': 'Backslash', ',': 'Comma', ';': 'Semicolon'}
CONCRETE = r"[!#$%&'+.^_`|~0-9A-Za-z-]+"
TOKEN = re.compile(r"[!*#$%&'+.^_`|~0-9A-Za-z-]+")
LANGUAGE = re.compile(r'[A-Za-z]{1,8}(?:-[A-Za-z0-9]{1,8})*')
QUALITY = re.compile(r'(?:0(?:\.[0-9]{0,3})?|1(?:\.0{0,3})?)')
QUOTED = re.compile(r'"(?:[^"\\]|\\.)*"')
ASCII = re.compile(r'[\x20-\x7e\t]*')


def bounded(text):
    return isinstance(text, str) and len(text) <= 8192 and ASCII.fullmatch(text) is not None


def valid_value(kind, value, offered):
    if kind == 'mediaType':
        if not offered and (value == '*/*' or re.fullmatch(CONCRETE + r'/\*', value)):
            return True
        return re.fullmatch(CONCRETE + '/' + CONCRETE, value) is not None
    if value == '*' and not offered:
        return True
    if kind == 'language':
        return LANGUAGE.fullmatch(value) is not None
    if kind in ('encoding', 'charset'):
        return re.fullmatch(CONCRETE, value) is not None
    raise ValueError('Input is outside the four supported kinds')


def specificity(kind, value, parameters, offer):
    name, offered, _ = offer
    if kind == 'mediaType':
        major, minor = value.split('/')
        lhs, rhs = name.split('/')
        if major not in ('*', lhs) or minor not in ('*', rhs) or any(offered.get(k) != v for k, v in parameters.items()):
            return -1
        return (0 if major == '*' else 1 if minor == '*' else 2) * 1000 + len(parameters)
    if value == '*':
        return 0
    if kind == 'language':
        return value.count('-') + 1 if name == value or name.startswith(value + '-') else -1
    return 1 if value == name else -1


def compare(left, right):
    return 'Less' if left < right else 'Equal' if left == right else 'Greater'


if __name__ == '__main__':
    with open(sys.argv[1]) as source:
        fold = Fold(json.load(source))
    for line in sys.stdin:
        print(json.dumps(fold.evaluate(json.loads(line))))
