"""Check the coverage map against the managed modules in the selected install."""
from collections import Counter
from pathlib import Path
import re

root = Path(__file__).resolve().parents[1]
inventory = (root / 'evidence/career-list.txt').read_text()
managed = Counter(re.findall(r'^[+-] (\S+) ', inventory, re.M))
mapped = Counter()
for line in (root / 'docs/Integration.md').read_text().splitlines():
    if line.startswith('| ') and not line.startswith('| Surface |'):
        mapped.update(line.split('|')[2].strip().split(', '))
if not managed or mapped != managed or any(v != 1 for v in mapped.values()):
    raise SystemExit(f'Missing: {managed-mapped}. Extra: {mapped-managed}. Check duplicates.')
print(f'{len(managed)} managed identifiers, each mapped to one primary integration test.')
