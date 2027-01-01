"""Check the actual WAC-Corporal readout in the throwaway editor fixture."""
from pathlib import Path
import sys

root = Path(sys.argv[1])
rows = (root/'pressurant.txt').read_text().splitlines()
expected = [
    'Propellants = ANFA22, IRFNA-III, Nitrogen',
    'missing = No Nitrogen feed',
    'empty = Nitrogen empty',
    'available = Connected',
]
if rows != expected:
    raise SystemExit(f'Unexpected feed result {rows!r}')
for name in ('missing','empty','available'):
    shot = root/f'nitrogen-{name}.png'
    if not shot.is_file() or shot.stat().st_size < 5000:
        raise SystemExit(f'Missing capture for {name}')
print('WAC-Corporal nitrogen availability and mixture checks passed')
