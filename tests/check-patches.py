"""Validate the effective engine modules in a ModuleManager cache without starting KSP."""
import sys
from collections import Counter
from pathlib import Path
import re

def records(cache):
    for block in cache.split('\nUrlConfig\n'):
        if '\n\tPART\n' not in block:
            continue
        name = re.search(r'(?m)^\t\tname = (.*)$', block)
        if not name:
            raise ValueError('Part has no name')
        modules = re.findall(r'(?ms)^\t\tMODULE\n\t\t\{\n(.*?)^\t\t\}', block)
        names = []
        for mod in modules:
            key = re.search(r'(?m)^\t\t\tname = (.*)$', mod)
            if key:
                names.append(key[1].strip())
        yield name[1], names

def check(cache):
    counts = Counter()
    issues = []
    for part, modules in records(cache):
        counts['parts'] += 1
        samplers = modules.count('ROUAirSampler')
        counts['air samplers'] += samplers
        if samplers != int(part == 'sensorBarometer'):
            issues.append(f'{part} has {samplers} air samplers')
        engines = {n for n in modules if n.startswith('ModuleEngines')}
        copies = modules.count('ROUPropellant')
        if engines:
            counts['engine parts'] += 1
        if 'ModuleEnginesRF' in engines:
            counts['RealFuels engine parts'] += 1
        if copies:
            counts['parts with supply readout module'] += 1
        if copies != int(bool(engines)):
            issues.append(f'{part} has {copies} readout modules and engine types {sorted(engines)}')
    print('\n'.join(f'{n} {k}' for k,n in counts.items()))
    if counts['air samplers'] != 1:
        issues.append('Expected one physical barometer with a sampler')
    if not counts['engine parts'] or not counts['RealFuels engine parts']:
        issues.append('Expected an engine set with RealFuels present')
    if issues:
        raise SystemExit('\n'.join(issues))
    print('One supply module per matched engine part. No duplicates or extra attachments.')

if __name__=='__main__':
    check(Path(sys.argv[1]).read_text(encoding='utf-8-sig'))
