"""Check the installed archive declarations against the human-owned coverage table."""

import json
from pathlib import Path
import re
import subprocess
import sys

ledger = Path(__file__).with_name('surface.md').read_text()
package = Path(sys.argv[1])
exports = json.loads((package / 'package.json').read_text())['exports']
rows = []
for line in ledger.splitlines():
    if not line.startswith('|'):
        continue
    columns = [part.strip() for part in line.strip('|').split('|')]
    if len(columns) == 4 and re.match(r'^[ACOPRS]1\.\.', columns[3]):
        rows.append(columns[:3])


def check(names, expected, what):
    if sorted(names) != sorted(expected) or len(names) != len(set(names)):
        sys.exit(f'{what}: observed {sorted(names)}, expected {sorted(expected)}')


check(list(exports), ['./' + name for name, *_ in rows], 'public module paths')
for name, value_names, type_names in rows:
    target = exports['./' + name]
    check(list(target), ['types', 'import'], 'conditions for ' + name)
    declarations = (package / target['types']).read_text().splitlines()
    values, types = [], []
    for line in declarations:
        if not line.startswith('export ') or line.strip() == 'export {};':
            continue
        match = re.match(r'export (?:declare )?(const|class|interface|type) (\w+)\b', line)
        if match is None:
            sys.exit(f'{name}: unsupported declaration: {line}')
        kind, member = match.groups()
        (types if kind in ('type', 'interface') else values).append(member)
    check(values, value_names.split(), name + ' values')
    module = (package / target['import']).resolve().as_uri()
    observed = subprocess.check_output([
        'node', '--input-type=module', '-e',
        'console.log(JSON.stringify(Object.keys(await import(process.argv[1]))))', module,
    ], text=True)
    check(json.loads(observed), value_names.split(), name + ' runtime exports')
    check(types, type_names.split(), name + ' type-only names')
print(f'{len(rows)} public module paths and named declaration inventories agreed')
