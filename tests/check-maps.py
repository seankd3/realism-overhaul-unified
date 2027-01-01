"""Keep graphics evidence tied to named bodies, units and actual DDS headers."""
import csv
import math
from pathlib import Path
import runpy
import struct
import tempfile

root = Path(__file__).resolve().parents[1]
dimensions = runpy.run_path(str(root/'tools/audit-worlds.py'))['dimensions']
with tempfile.TemporaryDirectory() as tmp:
    folder = Path(tmp)
    (folder/'a.dds').write_bytes(struct.pack('<4sIIII',b'DDS ',124,0,1024,2048)+bytes(108))
    assert dimensions(folder,'RSS-Textures/a') == '2048x1024'
    assert dimensions(folder,'RSS-Textures/b') == 'missing'
    (folder/'b.dds').write_bytes(b'DDS ')
    assert dimensions(folder,'RSS-Textures/b') == 'unknown'
    try:
        dimensions(folder,'RSS-Textures/../c')
    except ValueError:
        pass
    else:
        raise ValueError('Expected a pack-local map')

with (root/'worlds/coverage.csv').open() as f:
    planned = {row['body'] for row in csv.DictReader(f)}
with (root/'evidence/world-maps.csv').open() as f:
    maps = list(csv.DictReader(f))
bodies = {r['body'] for r in maps}
if not {'Earth','Moon','Mars'} <= bodies or bodies - planned:
    raise SystemExit(f'Check world coverage for the texture inventory. Unmapped bodies {bodies - planned}')
seen = set()
for r in maps:
    key = (r['body'],r['field'],r['url'])
    if key in seen:
        raise ValueError(f'Duplicate texture record {key}')
    seen.add(key)
    w,h = map(int,r['size'].split('x'))
    expected = str(round(math.tau*float(r['radius_m'])/w,2)) if w==2*h else ''
    if expected != r['nominal_equator_m_per_texel']:
        raise ValueError(f'Incorrect equatorial spacing on {key}')
print(f'{len(maps)} texture references on {len(bodies)} bodies cross-checked with world coverage')
