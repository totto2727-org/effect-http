"""Concretize the A1..A4 boundary; each expected value comes from the Python/FSL port."""

import itertools
import json
import sys
from collections import Counter
from negotiation import Fold


def cases():
    offers = {
        'mediaType': ['Text/Plain;p=one', 'Application/JSON'],
        'language': ['EN-us', 'en', 'es-MX'],
        'charset': ['UTF-8', 'ISO-8859-1'],
        'encoding': ['GZip', 'identity', 'br'],
    }
    for kind, supported in offers.items():
        first = supported[0].split(';')[0]
        wildcard = '*/*' if kind == 'mediaType' else '*'
        for header in [None, '', ' \t ', wildcard, f'{first};q=1,{wildcard}', f'{first};q=0,{wildcard}', f'{wildcard};q=0', ',x', 'x,', 'a*', '*/x']:
            for candidates in [supported, [], list(reversed(supported))]:
                yield 'kinds', kind, header, candidates
        for bad in [f'{first};q=1', wildcard, 'x/y/z', 'bad\x00', 'x' * 8193]:
            yield 'offers', kind, wildcard, supported + [bad]
        for n in [127, 128, 129]:
            yield 'member-count', kind, ','.join([first] * n), supported
            yield 'offer-count', kind, first, [first] * n
    for q in [f'0.{i:03d}' for i in range(1000)] + ['0', '0.', '1', '1.', '1.0', '1.00', '1.000', '', '.2', '00', '1.001', '0.0000', '"0.5"', '-1', '2', '1e-1']:
        yield 'quality', 'encoding', f'gzip;q={q},br;q=0.500', ['GZip', 'BR']
    for char in map(chr, range(256)):
        yield 'wire-code-unit', 'charset', 'a' + char + 'b', ['ab']
        yield 'wire-code-unit', 'mediaType', f'text/plain;p="a{char}b"', ['text/plain']
    for text in ['', 'a', ';', ',', '\\', '"', '""', '\\,', '\\;', '\\"', '\\\\', '"x"', ' \t']:
        for left, right in itertools.product(['', 'x', '\\'], ['','"','\\',';a=y', ',text/plain']):
            wire = f'text/plain;p="{left}{text}{right}'
            yield 'quote-state', 'mediaType', wire, [wire, 'Text/Plain']
    for key in ['__proto__', 'constructor', 'toString', '*', 'p', 'Q', 'charset']:
        for value in ['a', '""', '"UTF-8"', 'A', '']:
            base = f'text/plain;{key}={value}'
            yield 'parameters','mediaType', base, [base, 'text/plain']
            yield 'parameters','mediaType', f'{base};{key.upper()}=a', ['text/plain']
            yield 'parameters','mediaType', f'{base};q=0.5;p=x', ['text/plain']
    for n in [127,128,129]:
        member = 'text/plain' + ''.join(f';p{i}=v' for i in range(n))
        yield 'parameter-count','mediaType',member,[member]
    for n in [8191,8192,8193]:
        yield 'wire-length','encoding','g' * n,['g' * n]
        yield 'offer-length','encoding','*',['g' * n]
    for kind, header, supported in [
        ('language', 'en-US;q=0,en;q=0.5,*;q=1',['EN-us','en-GB','ja']),
        ('language', 'en-US',['en']), ('language','ab-12345678',['ab-12345678']),
        ('language','abcdefghij-x',['abcdefghij']), ('language','en-', ['en']),
        ('encoding','*;q=0.5,IDENTITY;q=0.001',['idEntity','gzip']),
        ('charset','utf-8;q=0,UTF-8;q=1,*',['utf-8']),
        ('mediaType','text/*;q=0.9,text/html;level=1;q=0,text/html;q=1',['text/html;level=1','text/plain','text/html']),
        ('mediaType','text/plain;P="A,B;C";charset=UTF-8',['text/plain;p="A,B;C";CHARSET="utf-8"']),
        ('mediaType','text/plain;p=A',['text/plain;p=a']), ('mediaType', '*/html', ['text/html']),
        ('mediaType','broken',['x']*129), ('mediaType','"',['x\x00']),
    ]:
        yield 'ordering',kind,header,supported


def main():
    with open(sys.argv[1]) as f:
        fold = Fold(json.load(f))
    counts = Counter()
    vectors = []
    for group, kind, header, offers in cases():
        case = {'kind':kind, 'header':header, 'offers':offers}
        vectors.append({'group': group, 'case': case, 'expected': fold.evaluate(case)})
        counts[group] += 1
    json.dump({'counts':counts, 'vectors':vectors}, sys.stdout, separators=(',', ':'))


if __name__ == '__main__':
    main()
