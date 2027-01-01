"""Check actual material bindings in the disposable Retooled RO profile."""
from pathlib import Path
import sys
directory = Path(sys.argv[1])
game = Path(sys.argv[2]).read_text(errors='replace')
log = (directory/'checks.txt').read_text().splitlines()
bindings = [line.split(' | ') for line in (directory/'verniers.txt').read_text().splitlines()]
target = "Squad/Parts/Engine/liquidEngineLV-1R/ksp_r_microEngine_diff"
if "[ROUnified] Restored stock vernier diffuse from Squad/zDeprecated/" not in game:
    raise SystemExit("The fallback was not exercised")
if "Cannot replace texture 'ksp_r_microEngine_diff'" in game:
    raise SystemExit("PartLoader still reported a missing vernier map")
for name, count in [('RO-KTDU5A',4),('RO-KTDU417',2),('RO_KVD1',2)]:
    matches = [row for row in bindings if row[0] == name and row[-2:] == [target,'256x256']]
    if len(matches) < count or f'{name} stock verniers = {len(matches)}' not in log:
        raise SystemExit(f'{name} expected stock material on {count} verniers, got {len(matches)} matches')
    print(f'{name} verified {len(matches)} material bindings')
