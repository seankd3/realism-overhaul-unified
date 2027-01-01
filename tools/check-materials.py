"""Read tests/materials.csx output. Tiny maps can be intentional constant colors or masks."""
import argparse
from collections import Counter
import csv
from pathlib import Path

def report(stream):
    rows = csv.reader(stream, strict=True)
    header = 'part,loaded,renderer,mesh,material,shader,slot,texture,width,height,state'.split(',')
    if next(rows, None) != header:
        raise ValueError('Expected the materials.csx CSV header')
    counts = {}
    tiny = Counter()
    for row in rows:
        part, loaded, renderer, mesh, material, shader, slot, texture, width, height, state = row
        if not part or state not in {'bound', 'unbound', 'missing part', 'missing prefab',
                                    'missing material', 'missing shader', 'no matching slots', 'no prefab materials'}:
            raise ValueError(f'Invalid part or state at line {rows.line_num}')
        counts.setdefault(part, Counter())[state] += 1
        if state == 'bound':
            w, h = int(width), int(height)
            if not loaded or not slot or not shader or min(w, h) <= 0:
                raise ValueError(f'Incomplete binding at line {rows.line_num}')
            if max(w, h) <= 16:
                tiny[(part, renderer, mesh, material, shader, slot, texture, w, h)] += 1
        elif width or height or texture:
            raise ValueError(f'Unexpected texture at line {rows.line_num}')
    if not counts:
        raise ValueError('Empty capture')
    for part, states in counts.items():
        print(part, ', '.join(f'{n} {state}' for state, n in states.items()))
    if not any(states['bound'] for states in counts.values()):
        raise ValueError('No bound textures in capture')
    print(f'Possible placeholders (both dimensions <= 16, review only): {tiny.total()} bindings')
    for (part, renderer, mesh, material, shader, slot, texture, w, h), n in tiny.items():
        print(f'  {n} × {part} | {renderer} | {mesh} | {material} | {shader} | {slot} | {texture or "(unnamed)"} | {w}x{h}')

if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('capture', type=Path)
    args = parser.parse_args()
    try:
        with args.capture.open(encoding='utf-8-sig', newline='') as stream:
            report(stream)
    except (ValueError, OSError, csv.Error) as error:
        parser.error(str(error))
