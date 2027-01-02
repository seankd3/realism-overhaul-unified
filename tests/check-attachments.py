"""Exercise the actual ModuleManager cache reader against missing and duplicate modules."""
from contextlib import redirect_stdout
from io import StringIO
from pathlib import Path
from runpy import run_path

check = run_path(str(Path(__file__).with_name('check-patches.py')))['check']


def part(name, modules):
    lines = ['UrlConfig', '{', '\tPART', '\t{', '\t\tname = '+name]
    for module in modules:
        lines.extend(['\t\tMODULE', '\t\t{', '\t\t\tname = '+module, '\t\t}'])
    return '\n'.join(lines+['\t}', '}', ''])


def accepted(records):
    with redirect_stdout(StringIO()):
        try:
            check(''.join(part(*record) for record in records.items()))
        except SystemExit:
            return False
    return True


valid = {'sensorBarometer': ['ModuleScienceExperiment', 'ROUAirSampler'],
         'stage': ['ModuleFuelTanks', 'ModuleEnginesRF', 'ROUPropellant', 'ROUFill'],
         'tank': ['ModuleFuelTanks', 'ROUFill'], 'strut': []}
if not accepted(valid):
    raise SystemExit('Valid mixed engine and tank parts rejected')
for host, module in [('sensorBarometer', 'ROUAirSampler'), ('stage', 'ROUPropellant'),
                     ('tank', 'ROUFill'), ('stage', 'ROUFill')]:
    if accepted({**valid, host: [m for m in valid[host] if m != module]}):
        raise SystemExit('Missed absent '+module)
    for target in (host, 'strut'):
        if accepted({**valid, target: [*valid[target], module]}):
            raise SystemExit(f'Missed extra {module} on {target}')
print('Combined engine and tank, missing, duplicate and misplaced module checks passed.')
