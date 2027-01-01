"""Inventory inputs in a fully patched RSS profile without copying images."""
from pathlib import Path
import csv
import math
import re
import struct
import sys

def dimensions(root, url):
    name = url.removeprefix('RSS-Textures/')
    if not re.fullmatch(r'[a-zA-Z0-9_./ -]+',name) or '..' in name or name.startswith('/'):
        raise ValueError(f'Unexpected texture path {url}')
    path = root / name
    if not path.suffix:
        path = path.with_suffix('.dds')
    if not path.resolve().is_relative_to(root.resolve()):
        raise ValueError('Texture outside the selected pack')
    if not path.is_file():
        return 'missing'
    with path.open('rb') as stream:
        header = stream.read(128)
    if len(header)!=128 or header[:4]!=b'DDS ' or header[4:8]!=struct.pack('<I',124):
        return 'unknown'
    h,w = struct.unpack_from('<II', header, 12)
    return f'{w}x{h}' if w and h else 'unknown'

def inventory(folder):
    data = (folder/'ModuleManager.ConfigCache').read_text(encoding='utf-8-sig')
    systems = [x for x in data.split('\nUrlConfig\n') if '\n\tKopernicus\n' in x]
    if len(systems)!=1:
        raise ValueError('Expected one patched Kopernicus system')
    for part in systems[0].split('\n\t\tBody\n')[1:]:
        def field(key, depth):
            match = re.search('^'+'\t'*depth+key+' = (.+)$',part,re.M)
            return match[1].strip() if match else ''
        name = field('name',3)
        radius = float(field('radius',4))
        body = field('cbNameLater',3) or name
        for key, url in sorted(set(re.findall(r'^\s*(\w+) = (RSS-Textures/[^\n]+)$',part,re.M))):
            size = dimensions(folder/'RSS-Textures',url)
            # Only a nominal spacing for a global equirectangular map.
            spacing = ''
            if re.fullmatch(r'[1-9]\d*x[1-9]\d*',size):
                width,height = map(int,size.split('x'))
                if width == 2*height:
                    spacing = round(2*math.pi*radius/width,2)
            yield [name,body,radius,key,url,size,spacing]

if __name__=='__main__':
    rows = list(inventory(Path(sys.argv[1])))
    if not rows:
        raise SystemExit('No RSS texture references found')
    with Path(sys.argv[2]).open('w',newline='') as f:
        writer=csv.writer(f,lineterminator='\n')
        writer.writerow(['config_name','body','radius_m','field','url','size','nominal_equator_m_per_texel'])
        writer.writerows(rows)
    print(f'{len(rows)} distinct body, field and path combinations on {len(set(r[1] for r in rows))} bodies')
    for size in ['missing','unknown']:
        print(size,sum(r[5]==size for r in rows))
